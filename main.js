const { app, BrowserWindow } = require('electron');
const path = require('path');

// Доверяем сертификату Минцифры для серверов GigaChat
app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  if (url.includes('sberbank.ru') || url.includes('giga.chat')) {
    event.preventDefault();
    callback(true);
  } else {
    callback(false);
  }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    title: 'ФинФлоу',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      webSecurity: false // Снимаем блокировку CORS для GigaChat API
    }
  });

  win.loadFile(path.join(__dirname, 'www/index.html'));
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
