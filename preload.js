const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kaClickMateDesktop", {
  sendMessage: (payload) => ipcRenderer.invoke("clickmate:message", payload),
  storageGet: (keys) => ipcRenderer.invoke("clickmate:storage-get", keys),
  storageSet: (values) => ipcRenderer.invoke("clickmate:storage-set", values),
  sidebarMessage: (request) => ipcRenderer.invoke("clickmate:sidebar-message", request),
  notifyPageReady: () => ipcRenderer.send("clickmate:page-ready"),
  clickMouse: (point) => ipcRenderer.invoke("clickmate:click-mouse", point),
  dragMouse: (points) => ipcRenderer.invoke("clickmate:drag-mouse", points)
});
