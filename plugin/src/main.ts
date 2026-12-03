import { App, DropdownComponent, FileSystemAdapter, ItemView, Notice, Plugin, PluginSettingTab, Setting, WorkspaceLeaf, requestUrl } from 'obsidian';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { ChatView, VIEW_TYPE_CHAT } from './ChatView';

interface MIAISettings {
	modelName: string;
	sharepointSite: string;
	sharepointClientId: string;
	sharepointClientSecret: string;
	sharepointFolder: string;
}

const DEFAULT_SETTINGS: MIAISettings = {
	modelName: 'llama3.1',
	sharepointSite: '',
	sharepointClientId: '',
	sharepointClientSecret: '',
	sharepointFolder: ''
}

export default class MIAIBrainPlugin extends Plugin {
	settings: MIAISettings;
	serverProcess: child_process.ChildProcess | null = null;
	serverPort: number | null = null;

	async onload() {
		await this.loadSettings();

		this.registerView(
			VIEW_TYPE_CHAT,
			(leaf) => new ChatView(leaf, { ...this.settings, serverPort: this.serverPort })
		);

		this.addRibbonIcon('brain', 'MI-AI Chat', () => {
			this.activateView();
		});

		this.addSettingTab(new MIAISettingTab(this.app, this));

		try {
			await this.startServer();
		} catch (error) {
			console.error('MI-AI: No se pudo iniciar FastAPI.', error);
			new Notice(`MI-AI: No se pudo iniciar FastAPI. ${this.errorMessage(error)}`, 10000);
		}
	}

	onunload() {
		this.stopServer();
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	findAvailablePort(startPort: number = 8000, maxPort: number = 8100): Promise<number> {
		return new Promise((resolve, reject) => {
			const tryPort = (port: number) => {
				if (port > maxPort) {
					reject(new Error('No available port found'));
					return;
				}

				const server = net.createServer();
				server.unref();
				server.on('error', () => {
					tryPort(port + 1);
				});

				server.listen(port, '127.0.0.1', () => {
					server.close(() => resolve(port));
				});
			};

			tryPort(startPort);
		});
	}

	private getPluginDirectory(): string {
		const adapter = this.app.vault.adapter;
		if (!(adapter instanceof FileSystemAdapter)) {
			throw new Error('MI-AI requiere un vault local de Obsidian Desktop.');
		}
		return path.join(adapter.getBasePath(), this.app.vault.configDir, 'plugins', this.manifest.id);
	}

	private getVenvPython(pluginDir: string): string {
		return path.join(
			pluginDir,
			'venv',
			process.platform === 'win32' ? 'Scripts' : 'bin',
			process.platform === 'win32' ? 'python.exe' : 'python'
		);
	}

	hasBackendEnvironment(): boolean {
		const pluginDir = this.getPluginDirectory();
		return fs.existsSync(this.getVenvPython(pluginDir))
			&& fs.existsSync(path.join(pluginDir, 'server.py'))
			&& fs.existsSync(path.join(pluginDir, 'requirements.txt'));
	}

	private detectPythonExecutable(): { command: string; args: string[] } {
		const versions = ['3.12', '3.11', '3.13', '3.10', '3.14'];
		const candidates: Array<{ command: string; args: string[] }> = [];
		if (process.platform === 'win32') {
			for (const version of versions) candidates.push({ command: 'py', args: [`-${version}`] });
			candidates.push({ command: 'python.exe', args: [] }, { command: 'python', args: [] });
		} else {
			for (const version of versions) candidates.push({ command: `python${version}`, args: [] });
			candidates.push({ command: 'python3', args: [] }, { command: 'python', args: [] });
			for (const basePath of [
				path.join(os.homedir(), '.local', 'bin'),
				'/opt/homebrew/bin',
				'/usr/local/bin',
			]) {
				for (const version of versions) {
					candidates.push({ command: path.join(basePath, `python${version}`), args: [] });
				}
			}
		}

		for (const candidate of candidates) {
			try {
				const versionOutput = child_process.execFileSync(
					candidate.command,
					[...candidate.args, '--version'],
					{ encoding: 'utf-8', stdio: 'pipe' }
				).trim();
				const match = versionOutput.match(/Python\s+(\d+)\.(\d+)\.(\d+)/i);
				if (match && Number(match[1]) === 3 && Number(match[2]) >= 10) {
					console.log(`MI-AI: Python detectado: ${candidate.command} (${versionOutput})`);
					return candidate;
				}
			} catch {
				continue;
			}
		}
		throw new Error('Instala Python 3.10 o superior y vuelve a preparar el backend.');
	}

	private runCommand(command: string, args: string[], cwd: string, label: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const child = child_process.spawn(command, args, { cwd, env: process.env });
			let output = '';
			const capture = (chunk: Buffer) => {
				const text = chunk.toString();
				output = (output + text).slice(-4000);
				console.log(`MI-AI ${label}: ${text.trimEnd()}`);
			};
			child.stdout?.on('data', capture);
			child.stderr?.on('data', capture);
			child.once('error', error => reject(new Error(`${label}: ${error.message}`)));
			child.once('close', code => {
				if (code === 0) {
					resolve();
				} else {
					reject(new Error(`${label} terminó con código ${code}. ${output.slice(-1200)}`));
				}
			});
		});
	}

	private async waitForServerReady(
		port: number,
		child: child_process.ChildProcess,
		getStartupError: () => Error | null
	): Promise<void> {
		const deadline = Date.now() + 180000;
		let lastError = 'FastAPI aún no respondió a /health.';
		while (Date.now() < deadline) {
			const startupError = getStartupError();
			if (startupError) throw new Error(`No se pudo iniciar FastAPI: ${startupError.message}`);
			if (child.exitCode !== null || child.signalCode !== null) {
				throw new Error(`El proceso FastAPI terminó antes de iniciar (código ${child.exitCode}).`);
			}
			try {
				const response = await requestUrl({
					url: `http://127.0.0.1:${port}/health`,
					throw: false,
				});
				if (response.status === 200 && response.json?.status === 'ok') return;
				lastError = `FastAPI devolvió HTTP ${response.status}.`;
			} catch (error) {
				lastError = this.errorMessage(error);
			}
			await new Promise(resolve => setTimeout(resolve, 500));
		}
		throw new Error(`FastAPI no quedó listo en 3 minutos. ${lastError}`);
	}

	errorMessage(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}

	async prepareBackend(onStatus: (status: string) => void): Promise<void> {
		const pluginDir = this.getPluginDirectory();
		const requirementsPath = path.join(pluginDir, 'requirements.txt');
		const serverScript = path.join(pluginDir, 'server.py');
		if (!fs.existsSync(requirementsPath) || !fs.existsSync(serverScript)) {
			throw new Error('No se encontró el backend empaquetado. Reconstruye MI-AI con npm run build.');
		}
		if (this.serverProcess) {
			const runningProcess = this.serverProcess;
			this.stopServer();
			if (runningProcess.exitCode === null && runningProcess.signalCode === null) {
				await new Promise<void>(resolve => runningProcess.once('close', () => resolve()));
			}
		}

		const venvPython = this.getVenvPython(pluginDir);
		let recreateVenv = !fs.existsSync(venvPython);
		if (!recreateVenv) {
			try {
				const version = child_process.execFileSync(venvPython, ['--version'], { encoding: 'utf-8' });
				const match = version.match(/Python\s+(\d+)\.(\d+)/i);
				recreateVenv = !match || Number(match[1]) !== 3 || Number(match[2]) < 10;
			} catch {
				recreateVenv = true;
			}
		}
		if (recreateVenv) {
			const python = this.detectPythonExecutable();
			onStatus('Creando un entorno Python 3.10+ aislado...');
			await this.runCommand(
				python.command,
				[...python.args, '-m', 'venv', ...(fs.existsSync(path.join(pluginDir, 'venv')) ? ['--clear'] : []), 'venv'],
				pluginDir,
				'venv'
			);
		}

		const pythonVersion = child_process.execFileSync(venvPython, ['--version'], { encoding: 'utf-8' }).trim();
		const versionMatch = pythonVersion.match(/Python\s+(\d+)\.(\d+)/i);
		if (!versionMatch || Number(versionMatch[1]) !== 3 || Number(versionMatch[2]) < 10) {
			throw new Error(`${pythonVersion} no es compatible. Elimina el venv del plugin y vuelve a prepararlo con Python 3.10+.`);
		}

		onStatus('Actualizando pip...');
		await this.runCommand(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip'], pluginDir, 'pip');
		onStatus('Instalando dependencias Python; la primera vez puede tardar varios minutos...');
		await this.runCommand(
			venvPython,
			['-m', 'pip', 'install', '-r', requirementsPath],
			pluginDir,
			'dependencias'
		);
		onStatus('Verificando dependencias...');
		await this.runCommand(venvPython, ['-m', 'pip', 'check'], pluginDir, 'pip check');
		await this.startServer();
	}

	async startServer(): Promise<void> {
		if (this.serverProcess) return;

		const pluginDir = this.getPluginDirectory();
		const serverScript = path.join(pluginDir, 'server.py');
		if (!fs.existsSync(serverScript)) {
			throw new Error('No se encontró server.py en la carpeta del plugin.');
		}
		const pythonExecutable = this.getVenvPython(pluginDir);
		if (!fs.existsSync(pythonExecutable)) {
			this.serverPort = null;
			this.updateViewSettings();
			new Notice('MI-AI: Abre Ajustes → MI-AI y pulsa “Preparar backend”.', 10000);
			return;
		}
		const versionOutput = child_process.execFileSync(pythonExecutable, ['--version'], { encoding: 'utf-8' });
		const versionMatch = versionOutput.match(/Python\s+(\d+)\.(\d+)/i);
		if (!versionMatch || Number(versionMatch[1]) !== 3 || Number(versionMatch[2]) < 10) {
			throw new Error(`${versionOutput.trim()} no es compatible. Pulsa “Preparar backend” para instalar Python 3.10+.`);
		}

		const port = await this.findAvailablePort(8000, 8100);
		const child = child_process.spawn(pythonExecutable, [serverScript], {
			cwd: pluginDir,
			env: {
				...process.env,
				MIAI_PORT: String(port),
				MIAI_MODEL: this.settings.modelName
			}
		});
		this.serverProcess = child;

		child.stdout?.on('data', (data) => {
			console.log(`MI-AI Server: ${data}`);
		});

		child.stderr?.on('data', (data) => {
			console.error(`MI-AI Server Error: ${data}`);
		});

		child.on('close', (code) => {
			console.log(`MI-AI Server cerrado con código ${code}`);
			if (this.serverProcess === child) {
				this.serverProcess = null;
				this.serverPort = null;
				this.updateViewSettings();
			}
		});
		let startupError: Error | null = null;
		child.on('error', error => {
			startupError = error;
			console.error('MI-AI: Error al iniciar FastAPI.', error);
		});

		try {
			await this.waitForServerReady(port, child, () => startupError);
		} catch (error) {
			child.kill();
			if (this.serverProcess === child) this.serverProcess = null;
			this.serverPort = null;
			this.updateViewSettings();
			throw error;
		}

		this.serverPort = port;
		this.updateViewSettings();
		new Notice('MI-AI: FastAPI está listo.', 4000);
	}

	updateViewSettings() {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		for (const leaf of leaves) {
			if (leaf.view instanceof ChatView) {
				Object.assign(leaf.view.settings, { ...this.settings, serverPort: this.serverPort });
			}
		}
	}

	stopServer() {
		const child = this.serverProcess;
		this.serverProcess = null;
		this.serverPort = null;
		this.updateViewSettings();
		child?.kill();
	}

	async restartServer(): Promise<void> {
		const child = this.serverProcess;
		if (this.serverProcess) {
			this.stopServer();
			if (child && child.exitCode === null && child.signalCode === null) {
				await new Promise<void>(resolve => child.once('close', () => resolve()));
			}
		}
		await this.startServer();
	}

	async activateView() {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_CHAT);

		if (leaves.length > 0) {
			leaf = leaves[0];
		} else {
			leaf = workspace.getRightLeaf(false);
			if (leaf) {
				await leaf.setViewState({ type: VIEW_TYPE_CHAT, active: true });
			}
		}

		if (leaf) {
			workspace.revealLeaf(leaf);
		}
	}
}

class MIAISettingTab extends PluginSettingTab {
	plugin: MIAIBrainPlugin;

	constructor(app: App, plugin: MIAIBrainPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		const noteEl = containerEl.createEl('p', {
			attr: {
				style: 'margin: 0 0 16px 0; color: var(--text-muted); font-size: 0.9em; line-height: 1.45; font-style: italic;'
			}
		});
		noteEl.setText('Requiere Python 3.10+, Ollama y un modelo local. Prepara el backend una vez desde aquí; se instala en un entorno aislado.');

		const backendSetting = new Setting(containerEl)
			.setName('Backend de MI-AI')
			.setDesc(this.plugin.hasBackendEnvironment()
				? 'El entorno Python del plugin está disponible. Puedes reparar o actualizar sus dependencias.'
				: 'Prepara el entorno Python e instala las dependencias necesarias para FastAPI.');
		backendSetting.addButton(button => button
			.setButtonText(this.plugin.hasBackendEnvironment() ? 'Reparar / actualizar' : 'Preparar backend')
			.onClick(async () => {
				button.setDisabled(true);
				button.setButtonText('Preparando...');
				new Notice('MI-AI: La preparación puede tardar varios minutos la primera vez.', 8000);
				try {
					await this.plugin.prepareBackend(status => backendSetting.setDesc(status));
					backendSetting.setDesc('Backend listo y conectado a FastAPI.');
				} catch (error) {
					const message = this.plugin.errorMessage(error);
					console.error('MI-AI: No se pudo preparar el backend.', error);
					backendSetting.setDesc(`No se pudo preparar el backend: ${message}`);
					new Notice(`MI-AI: Error preparando el backend. ${message}`, 12000);
				} finally {
					button.setDisabled(false);
					button.setButtonText(this.plugin.hasBackendEnvironment() ? 'Reparar / actualizar' : 'Preparar backend');
				}
			}));
        
        const modelSetting = new Setting(containerEl)
			.setName('Modelo de Ollama')
			.setDesc('Selecciona un modelo descargado en Ollama.');
		let modelDropdown: DropdownComponent;
		modelSetting.addDropdown(dropdown => {
			modelDropdown = dropdown;
			dropdown.addOption('', 'Cargando modelos...');
			dropdown.setDisabled(true);
			dropdown.onChange(async (value) => {
				if (!value) return;
				this.plugin.settings.modelName = value;
				await this.plugin.saveSettings();
			});
		});
		modelSetting.addButton(button => button
				.setButtonText('Actualizar')
				.setTooltip('Volver a consultar los modelos locales de Ollama')
				.onClick(() => this.loadOllamaModels(modelDropdown, modelSetting))
				.buttonEl.addClass('miai-settings-button'));
		void this.loadOllamaModels(modelDropdown, modelSetting);

		new Setting(containerEl)
			.setName('Reiniciar Servidor')
			.setDesc('Detiene e inicia el servidor de nuevo para aplicar cambios.')
			.addButton(btn => btn
				.setButtonText('Reiniciar Now')
				.onClick(async () => {
					try {
						await this.plugin.restartServer();
					} catch (error) {
						const message = this.plugin.errorMessage(error);
						console.error('MI-AI: No se pudo reiniciar FastAPI.', error);
						new Notice(`MI-AI: No se pudo reiniciar FastAPI. ${message}`, 10000);
					}
				})
				.buttonEl.addClass('miai-settings-button'));

        containerEl.createEl('h3', { text: 'Configuración de SharePoint' });

        new Setting(containerEl)
            .setName('SharePoint Site URL')
            .addText(text => text
                .setValue(this.plugin.settings.sharepointSite)
                .onChange(async (val) => { this.plugin.settings.sharepointSite = val; await this.plugin.saveSettings(); }));

        new Setting(containerEl)
            .setName('Client ID (Azure App)')
            .addText(text => text
                .setValue(this.plugin.settings.sharepointClientId)
                .onChange(async (val) => { this.plugin.settings.sharepointClientId = val; await this.plugin.saveSettings(); }));

        new Setting(containerEl)
            .setName('Client Secret')
            .addText(text => text
                .setValue(this.plugin.settings.sharepointClientSecret)
                .onChange(async (val) => { this.plugin.settings.sharepointClientSecret = val; await this.plugin.saveSettings(); }));

        new Setting(containerEl)
            .setName('Carpeta Relativa (Server-Relative URL)')
            .setDesc('Ej: /sites/tusitio/Shared Documents/General')
            .addText(text => text
                .setValue(this.plugin.settings.sharepointFolder)
                .onChange(async (val) => { this.plugin.settings.sharepointFolder = val; await this.plugin.saveSettings(); }));
	}

	async loadOllamaModels(
		dropdown: DropdownComponent,
		setting: Setting
	): Promise<void> {
		dropdown.selectEl.empty();
		dropdown.addOption('', 'Cargando modelos...');
		dropdown.setDisabled(true);
		setting.setDesc('Detectando modelos locales de Ollama...');

		try {
			const response = await requestUrl('http://127.0.0.1:11434/api/tags');
			const models = response.json?.models;
			if (!Array.isArray(models)) {
				throw new Error('La respuesta de Ollama no contiene una lista de modelos.');
			}

			dropdown.selectEl.empty();
			const modelNames = models
				.map((model: { name?: unknown }) => model.name)
				.filter((name: unknown): name is string => typeof name === 'string' && name.length > 0);

			for (const name of modelNames) {
				dropdown.addOption(name, name);
			}

			const selectedModel = this.plugin.settings.modelName;
			if (selectedModel && !modelNames.includes(selectedModel)) {
				dropdown.addOption(selectedModel, `${selectedModel} (no detectado localmente)`);
			}

			if (modelNames.length === 0) {
				dropdown.addOption('', 'No hay modelos locales');
				setting.setDesc('Ollama está disponible, pero no se encontraron modelos descargados.');
			} else {
				setting.setDesc('Elige un modelo descargado en Ollama. Reinicia el servidor para aplicar el cambio.');
			}

			if (selectedModel) dropdown.setValue(selectedModel);
			dropdown.setDisabled(modelNames.length === 0);
		} catch (error) {
			dropdown.selectEl.empty();
			if (this.plugin.settings.modelName) {
				dropdown.addOption(this.plugin.settings.modelName, `${this.plugin.settings.modelName} (sin verificar)`);
				dropdown.setValue(this.plugin.settings.modelName);
			} else {
				dropdown.addOption('', 'Ollama no disponible');
			}
			dropdown.setDisabled(true);
			setting.setDesc('No se pudo consultar Ollama en 127.0.0.1:11434. Inícialo y pulsa Actualizar.');
			console.error('MI-AI: No se pudieron detectar los modelos locales de Ollama.', error);
		}
	}
}
