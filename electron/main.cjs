const { app, BrowserWindow, dialog, session, shell } = require('electron');
const path = require('path');

// Smooth 60fps WebGL2 rendering on Windows & Linux GPUs
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Known USB-UART vendor IDs for ESP32 Balance Boards (Silicon Labs CP210x, QinHeng CH340/CH9102, FTDI, Espressif native USB)
const ESP32_VENDOR_IDS = new Set(['10c4', '1a86', '0403', '303a', '4348']);

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Ski or Rye',
    backgroundColor: '#0b1526',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.setMenuBarVisibility(false);

  // Open external URLs (such as PayPal Jagertee tip link) in the user's default system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Support F11 fullscreen toggle natively on Windows & Linux desktop
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });

  // Enable Web Serial API for the DIY ESP32 + MPU6050 Balance Board without Chrome
  const ses = session.defaultSession;

  ses.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'serial') return true;
    return true;
  });

  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType === 'serial') return true;
    return false;
  });

  ses.on('select-serial-port', async (event, portList, _webContents, callback) => {
    event.preventDefault();
    if (!portList || portList.length === 0) {
      callback('');
      return;
    }

    // Automatically match a single connected ESP32 board
    const espMatches = portList.filter((p) => {
      const vid = String(p.vendorId || '').toLowerCase().replace(/^0x/, '').padStart(4, '0');
      const name = `${p.displayName || ''} ${p.portName || ''}`.toLowerCase();
      return (
        ESP32_VENDOR_IDS.has(vid) ||
        name.includes('cp210') ||
        name.includes('ch340') ||
        name.includes('ch9102') ||
        name.includes('esp32') ||
        name.includes('usb') ||
        name.includes('ttyusb') ||
        name.includes('ttyacm')
      );
    });

    if (espMatches.length === 1) {
      callback(espMatches[0].portId);
      return;
    }

    if (portList.length === 1) {
      callback(portList[0].portId);
      return;
    }

    // Multiple serial ports connected: let the player pick their ESP32 board
    const buttons = portList.map(
      (p) => `${p.portName}${p.displayName ? ` (${p.displayName})` : ''}`
    );
    buttons.push('Abbrechen / Cancel');

    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'Ski or Rye – ESP32 Balance-Board auswählen',
      message: 'Wähle den USB-Port deines ESP32 Balance-Boards:',
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
    });

    if (response >= 0 && response < portList.length) {
      callback(portList[response].portId);
    } else {
      callback('');
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
