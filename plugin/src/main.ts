import { App, Plugin, PluginSettingTab, Setting, WorkspaceLeaf, ItemView } from 'obsidian';
import * as child_process from 'child_process';
import * as net from 'net';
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

		// Auto-start server
		await this.startServer();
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

	detectPythonExecutable(): string {
		const candidates = [];
		const minMajor = 3;
		const minMinor = 8;

		if (process.platform === 'win32') {
			candidates.push('python.exe', 'py.exe');
		} else {
			candidates.push('python3', 'python');
		}

		for (const candidate of candidates) {
			try {
				const versionOutput = child_process.execSync(`${candidate} --version`, { encoding: 'utf-8' }).trim();
				const match = versionOutput.match(/Python\s+(\d+)\.(\d+)\.(\d+)/i);
				if (!match) {
					continue;
				}

				const major = Number(match[1]);
				const minor = Number(match[2]);

				if (major > minMajor || (major === minMajor && minor >= minMinor)) {
					console.log(`MI-AI: Usando Python detectado: ${candidate} (${versionOutput})`);
					return candidate;
				}
			} catch (error) {
				continue;
			}
		}

		console.warn('MI-AI: No se encontró un Python 3.8+ válido en PATH; usando python por defecto.');
		return 'python';
	}

	async startServer() {
		if (this.serverProcess) return;

		console.log('MI-AI: Iniciando servidor...');
		const pluginDir = path.dirname(this.app.vault.configDir);
		const serverScript = path.join(pluginDir, 'server.py');
		const pythonExecutable = this.detectPythonExecutable();

		let port = await this.findAvailablePort(8000, 8100);
		this.serverPort = port;

		this.serverProcess = child_process.spawn(pythonExecutable, [serverScript], {
			cwd: pluginDir,
			env: { ...process.env, MIAI_PORT: String(port) }
		});

		this.serverProcess.stdout?.on('data', (data) => {
			console.log(`MI-AI Server: ${data}`);
		});

		this.serverProcess.stderr?.on('data', (data) => {
			console.error(`MI-AI Server Error: ${data}`);
		});

		this.serverProcess.on('close', (code) => {
			console.log(`MI-AI Server cerrado con código ${code}`);
			this.serverProcess = null;
		});
		this.updateViewSettings();
	}

	updateViewSettings() {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		for (const leaf of leaves) {
			if (leaf.view instanceof ChatView) {
				(leaf.view as any).settings = { ...this.settings, serverPort: this.serverPort };
			}
		}
	}

	stopServer() {
		if (this.serverProcess) {
			this.serverProcess.kill();
			this.serverProcess = null;
		}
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
		noteEl.setText('Requiere Python 3.8 o superior. Se detecta automáticamente desde PATH y el puerto se asigna automáticamente.');
        
        new Setting(containerEl)
			.setName('Modelo de Ollama')
			.setDesc('Nombre del modelo descargado en Ollama.')
			.addText(text => text
				.setPlaceholder('llama3.1')
				.setValue(this.plugin.settings.modelName)
				.onChange(async (value) => {
					this.plugin.settings.modelName = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Reiniciar Servidor')
			.setDesc('Detiene e inicia el servidor de nuevo para aplicar cambios.')
			.addButton(btn => btn
				.setButtonText('Reiniciar Now')
				.onClick(() => {
					this.plugin.stopServer();
					this.plugin.startServer();
				}));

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
}
