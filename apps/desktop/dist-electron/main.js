import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, net, protocol, session } from 'electron';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const rendererRoot = path.resolve(__dirname, '../dist');
const rendererUrl = 'voxinvoice://desktop/index.html';
const localDevOrigins = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
protocol.registerSchemesAsPrivileged([
    { scheme: 'voxinvoice', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
let mainWindow = null;
function getOrCreateDeviceId() {
    const deviceFile = path.join(app.getPath('userData'), 'device-identity.json');
    try {
        if (fs.existsSync(deviceFile)) {
            const parsed = JSON.parse(fs.readFileSync(deviceFile, 'utf8'));
            if (parsed.deviceId)
                return parsed.deviceId;
        }
    }
    catch {
        // Fall through and regenerate
    }
    const deviceId = crypto.randomUUID();
    fs.writeFileSync(deviceFile, JSON.stringify({ deviceId }), { encoding: 'utf8', mode: 0o600 });
    return deviceId;
}
function validateIpcSender(event) {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
        !allowedPage(event.senderFrame?.url ?? '')) {
        throw new Error('Blocked unauthorized IPC sender.');
    }
}
function allowedPage(value) {
    try {
        const url = new URL(value);
        if (url.username || url.password)
            return false;
        return isDev ? localDevOrigins.has(url.origin) : url.protocol === 'voxinvoice:' && url.host === 'desktop' && url.pathname === '/index.html';
    }
    catch {
        return false;
    }
}
function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1024,
        minHeight: 700,
        backgroundColor: '#101820',
        title: 'VOXINVOICE AI',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
            devTools: isDev,
        },
    });
    // Block any new window creation or external navigation
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, url) => { if (!allowedPage(url))
        event.preventDefault(); });
    mainWindow.webContents.on('will-redirect', (event, url) => { if (!allowedPage(url))
        event.preventDefault(); });
    mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
    if (isDev && process.env.VITE_DEV_SERVER_URL) {
        if (!allowedPage(process.env.VITE_DEV_SERVER_URL))
            throw new Error('Use the local renderer development server.');
        void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    }
    else {
        void mainWindow.loadURL(rendererUrl);
    }
}
app.whenReady().then(() => {
    protocol.handle('voxinvoice', request => {
        try {
            const url = new URL(request.url);
            const pathname = decodeURIComponent(url.pathname);
            if (url.host !== 'desktop' || url.username || url.password || pathname.includes('\\'))
                return new Response(null, { status: 403 });
            const file = path.resolve(rendererRoot, `.${pathname === '/' ? '/index.html' : pathname}`);
            const relative = path.relative(rendererRoot, file);
            if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
                return new Response(null, { status: 403 });
            return net.fetch(pathToFileURL(file).href);
        }
        catch {
            return new Response(null, { status: 400 });
        }
    });
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
        callback(Boolean(webContents === mainWindow?.webContents && permission === 'media' && details.isMainFrame &&
            allowedPage(details.requestingUrl) && 'mediaTypes' in details &&
            details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'));
    });
    ipcMain.handle('app:get-info', (event) => {
        validateIpcSender(event);
        return {
            version: app.getVersion(),
            platform: process.platform,
            deviceId: getOrCreateDeviceId(),
        };
    });
    createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0)
            createWindow();
    });
});
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin')
        app.quit();
});
//# sourceMappingURL=main.js.map