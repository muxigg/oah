'use strict';

const { contextBridge } = require('electron');

// The renderer stays ordinary web code. Keeping this bridge tiny makes it clear
// that the desktop app does not expose Node or filesystem APIs to page scripts.
contextBridge.exposeInMainWorld('woodlandDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
}));
