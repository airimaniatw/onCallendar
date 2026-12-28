'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// 渲染程序只能透過這裡的白名單介面與主程序通訊
contextBridge.exposeInMainWorld('api', {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch) => ipcRenderer.invoke('settings:save', patch),
    exportFile: (payload) => ipcRenderer.invoke('settings:exportFile', payload),
    importFile: (payload) => ipcRenderer.invoke('settings:importFile', payload)
  },

  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    state: () => ipcRenderer.invoke('auth:state'),
    connect: () => ipcRenderer.invoke('auth:connect'),
    setClientId: (clientId, clientSecret) => ipcRenderer.invoke('auth:setClientId', { clientId, clientSecret }),
    disconnect: (accountId) => ipcRenderer.invoke('auth:disconnect', { accountId }),
    setAccountEnabled: (accountId, enabled) => ipcRenderer.invoke('auth:setAccountEnabled', { accountId, enabled }),
    onState: (callback) => {
      const handler = (_event, state) => callback(state);
      ipcRenderer.on('auth:state', handler);
      return () => ipcRenderer.removeListener('auth:state', handler);
    }
  },

  gcal: {
    calendars: () => ipcRenderer.invoke('gcal:calendars'),
    selectCalendars: (keys) => ipcRenderer.invoke('gcal:selectCalendars', keys),
    events: (payload) => ipcRenderer.invoke('gcal:events', payload),
    getEvent: (payload) => ipcRenderer.invoke('gcal:event:get', payload),
    createEvent: (payload) => ipcRenderer.invoke('gcal:event:create', payload),
    updateEvent: (payload) => ipcRenderer.invoke('gcal:event:update', payload),
    moveEvent: (payload) => ipcRenderer.invoke('gcal:event:move', payload),
    deleteEvent: (payload) => ipcRenderer.invoke('gcal:event:delete', payload)
  },

  ics: {
    pick: () => ipcRenderer.invoke('calendar:pick-ics'),
    save: (payload) => ipcRenderer.invoke('calendar:save-ics', payload),
    sync: (payload) => ipcRenderer.invoke('calendar:sync-ics', payload)
  },

  local: {
    pickDir: () => ipcRenderer.invoke('calendar:pick-local-dir'),
    list: () => ipcRenderer.invoke('calendar:local:list'),
    save: (payload) => ipcRenderer.invoke('calendar:local:save', payload),
    split: (payload) => ipcRenderer.invoke('calendar:local:split', payload),
    remove: (payload) => ipcRenderer.invoke('calendar:local:delete', payload),
    backup: () => ipcRenderer.invoke('calendar:local:backup')
  },

  clipboard: {
    read: () => ipcRenderer.invoke('clipboard:read'),
    ocr: (dataUrl) => ipcRenderer.invoke('clipboard:ocr', dataUrl)
  },

  win: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    hide: () => ipcRenderer.invoke('win:hide'),
    close: () => ipcRenderer.invoke('win:close'),
    setOpacity: (v) => ipcRenderer.invoke('win:setOpacity', v),
    reveal: (on, mods, explicit) => ipcRenderer.invoke('win:reveal', on, mods, explicit),
    pointerLeave: () => ipcRenderer.send('win:pointer-leave'),
    armModal: () => ipcRenderer.invoke('win:modal-arm'),
    setModifiers: (mods) => ipcRenderer.send('win:modifiers', mods),
    setDragging: (on) => ipcRenderer.send('win:dragging', Boolean(on)),
    modal: (on) => ipcRenderer.invoke('win:modal', on),
    setLocked: (v) => ipcRenderer.invoke('win:setLocked', v),
    setBounds: (b) => ipcRenderer.invoke('win:setBounds', b),
    getBounds: () => ipcRenderer.invoke('win:getBounds'),
    alwaysOnTop: (flag) => ipcRenderer.invoke('win:alwaysOnTop', flag),
    raiseOnce: () => ipcRenderer.invoke('win:raise-once'),
    /* Esc 兩段式：釘選中先掉釘，未釘選則下沉 */
    escUnpin: () => ipcRenderer.invoke('win:esc-unpin'),
    onTheme: (cb) => ipcRenderer.on('app:theme', (_e, theme) => cb(theme)),
    setDesktopSize: (flag) => ipcRenderer.invoke('win:setDesktopSize', flag),
    displays: () => ipcRenderer.invoke('win:displays'),
    moveToDisplay: (id) => ipcRenderer.invoke('win:moveToDisplay', id),
    onEdgeCue: (cb) => ipcRenderer.on('edge:cue', (_e, payload) => cb(payload))
  },

  system: {
    ocrStatus: () => ipcRenderer.invoke('system:ocrStatus')
  },

  hotkey: {
    set: (accelerator) => ipcRenderer.invoke('hotkey:set', accelerator),
    setAll: (map) => ipcRenderer.invoke('hotkey:setAll', map),
    setOne: (payload) => ipcRenderer.invoke('hotkey:setOne', payload)
  },

  tray: {
    setBehavior: (payload) => ipcRenderer.invoke('tray:setBehavior', payload)
  },

  openExternal: (url) => ipcRenderer.invoke('shell:open', url),

  getAutoStart: () => ipcRenderer.invoke('app:getAutoStart'),
  setAutoStart: (enabled) => ipcRenderer.invoke('app:setAutoStart', Boolean(enabled)),

  onOpenSettings: (cb) => ipcRenderer.on('open-settings', () => cb()),
  onPinState: (cb) => ipcRenderer.on('win:pin-state', (_e, on) => cb(on)),
  onOpenEditor: (cb) => ipcRenderer.on('open-editor', (_e, payload) => cb(payload)),
  onOpenNewEvent: (cb) => ipcRenderer.on('open-new-event', () => cb()),
  onOpenImport: (cb) => ipcRenderer.on('open-import', () => cb()),
  onOpenView: (cb) => ipcRenderer.on('open-view', (_e, view) => cb(view)),
  onFocusSearch: (cb) => ipcRenderer.on('focus-search', () => cb()),

  bubble: {
    edit: (payload) => ipcRenderer.send('bubble:edit', payload),
    hide: () => ipcRenderer.send('bubble:hide'),
    keep: () => ipcRenderer.send('bubble:keep'),
    openMain: (view) => ipcRenderer.send('bubble:open-main', { view: view || 'today' }),
    newEvent: () => ipcRenderer.send('bubble:new-event'),
    importClipboard: () => ipcRenderer.send('bubble:import'),
    resize: (height) => ipcRenderer.send('bubble:resize', height),
    openSettings: () => ipcRenderer.send('bubble:open-settings'),
    onRefresh: (cb) => ipcRenderer.on('bubble:refresh', () => cb()),
    onCollapsed: (cb) => ipcRenderer.on('bubble:collapsed', (_e, payload) => cb(payload))
  }
});
