const {
  app,
  BrowserView,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  safeStorage,
  session
} = require("electron");
const { autoUpdater } = require("electron-updater");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

const KHAN_ACADEMY_URL = "https://vi.khanacademy.org";
const TRUSTED_HOST = /(^|\.)khanacademy\.org$/i;
const TRUSTED_IMAGE_HOST =
  /(^|\.)(khanacademy\.org|kastatic\.org|khanacademyusercontent\.org|khanacademyusercontent\.com|ka-perseus-graphie\.s3\.amazonaws\.com)$/i;
const DEFAULT_GEMINI_MODEL = "gemini-auto";
const GEMINI_MODELS = new Set([
  DEFAULT_GEMINI_MODEL,
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-2.5-flash"
]);
const modelListCache = new Map();
const MODEL_LIST_CACHE_MS = 30 * 60 * 1000;
const SIDEBAR_FIELD_IDS = new Set([
  "ka-quizpeek-keys",
  "ka-pinned-url",
  "ka-accounts-input",
  "ka-wait-sec",
  "ka-start-idx"
]);
const SIDEBAR_BUTTON_IDS = new Set([
  "ka-test-quizpeek",
  "ka-pin-current",
  "ka-btn-start",
  "ka-btn-stop",
  "ka-btn-reset"
]);
let mainWindow = null;
let sidebarView = null;
let sidebarCollapsed = false;
let updateCheckInProgress = false;
const pendingSidebarFields = new Map();

function isVisionCapableModelName(name) {
  const normalized = String(name || "").toLowerCase();
  return (
    /^gemini/i.test(normalized) &&
    !/(tts|embedding|aqa|bidi|imagen|veo|image-generation|video)/i.test(normalized)
  );
}

function cacheAvailableModels(apiKey, models) {
  const cacheKey = createHash("sha256").update(apiKey).digest("hex");
  if (modelListCache.size >= 32 && !modelListCache.has(cacheKey)) {
    modelListCache.delete(modelListCache.keys().next().value);
  }
  modelListCache.set(cacheKey, { cachedAt: Date.now(), models });
}

function getCachedAvailableModels(apiKey) {
  const cacheKey = createHash("sha256").update(apiKey).digest("hex");
  const cached = modelListCache.get(cacheKey);
  if (!cached) return [];
  if (Date.now() - cached.cachedAt >= MODEL_LIST_CACHE_MS) {
    modelListCache.delete(cacheKey);
    return [];
  }
  return cached.models;
}

function getModelSpeedRank(name) {
  const normalized = String(name || "").toLowerCase();
  if (/flash/.test(normalized) && !/lite/.test(normalized)) return 0;
  if (/flash.*lite|lite.*flash/.test(normalized)) return 1;
  if (/pro/.test(normalized)) return 2;
  return 3;
}

app.commandLine.appendSwitch("lang", "vi");

function getStateFilePath() {
  return path.join(app.getPath("userData"), "clickmate-state.enc");
}

function isKhanAcademyUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && TRUSTED_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

function normalizeKhanAcademyUrl(value) {
  const url = new URL(value);
  const isLocalizedHost =
    url.hostname === "khanacademy.org" ||
    url.hostname === "www.khanacademy.org" ||
    /^[a-z]{2}(?:-[a-z]+)?\.khanacademy\.org$/i.test(url.hostname);
  if (url.protocol === "https:" && isLocalizedHost) {
    url.hostname = "vi.khanacademy.org";
  }
  return url.href;
}

async function readState() {
  try {
    const encrypted = await fs.readFile(getStateFilePath());
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Mã hóa lưu trữ an toàn chưa khả dụng trên thiết bị này.");
    }
    return JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeState(values) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Không thể lưu dữ liệu vì mã hóa an toàn chưa khả dụng.");
  }
  const current = await readState();
  const encrypted = safeStorage.encryptString(JSON.stringify({ ...current, ...values }));
  const stateFilePath = getStateFilePath();
  await fs.mkdir(path.dirname(stateFilePath), { recursive: true });
  await fs.writeFile(stateFilePath, encrypted);
}

async function getKhanCookies() {
  const cookies = await session.defaultSession.cookies.get({});
  return cookies.filter((cookie) =>
    cookie.domain.replace(/^\./, "").toLowerCase().endsWith("khanacademy.org")
  );
}

async function sendDesktopMessage(request) {
  if (!request || typeof request.action !== "string") {
    throw new Error("Yêu cầu không hợp lệ.");
  }

  if (request.action === "CHECK_KA_AUTH") {
    const cookies = await getKhanCookies();
    return {
      isLoggedIn: cookies.some(
        (cookie) =>
          (cookie.name === "KAAS" || cookie.name === "KAID") &&
          cookie.value &&
          cookie.value.length > 5
      )
    };
  }

  if (request.action === "CLEAR_KA_SESSION") {
    const cookies = await getKhanCookies();
    await Promise.all(
      cookies.map((cookie) => {
        const domain = cookie.domain.replace(/^\./, "");
        const protocol = cookie.secure ? "https:" : "http:";
        const url = `${protocol}//${domain}${cookie.path}`;
        return session.defaultSession.cookies.remove(url, cookie.name);
      })
    );
    return { success: true };
  }

  if (request.action === "FETCH_IMAGE_BASE64") {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return { success: false, error: "Địa chỉ ảnh không hợp lệ." };
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !TRUSTED_IMAGE_HOST.test(url.hostname)
    ) {
      return { success: false, error: "Chỉ hỗ trợ tải ảnh qua HTTPS." };
    }

    const response = await net.fetch(url.toString());
    if (!response.ok) {
      return { success: false, error: `HTTP ${response.status}` };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 10 * 1024 * 1024) {
      return { success: false, error: "Ảnh vượt quá giới hạn 10 MB." };
    }
    return {
      success: true,
      mimeType: response.headers.get("content-type") || "image/png",
      base64: bytes.toString("base64")
    };
  }

  if (request.action === "QUIZPEEK_TEST_CONNECTION") {
    const apiKeys = Array.isArray(request.apiKeys)
      ? request.apiKeys.map((key) => String(key || "").trim()).filter(Boolean)
      : [];
    if (apiKeys.length === 0) {
      return { success: false, error: "Chưa nhập Google AI Studio API key." };
    }

    for (let keyIndex = 0; keyIndex < apiKeys.length; keyIndex += 1) {
      const key = apiKeys[keyIndex];
      if (key.length < 30) {
        continue;
      }

      try {
        const listController = new AbortController();
        const listTimeout = setTimeout(() => listController.abort(), 30000);
        const listResponse = await net.fetch(
          "https://generativelanguage.googleapis.com/v1beta/models",
          {
            headers: { "x-goog-api-key": key },
            signal: listController.signal
          }
        );
        clearTimeout(listTimeout);
        const listData = await listResponse.json();
        if (!listResponse.ok) {
          return {
            success: false,
            error: `Key #${keyIndex + 1}: ${listData?.error?.message || `HTTP ${listResponse.status}`}`,
            activeKeyIndex: keyIndex
          };
        }

        const modelNames = (Array.isArray(listData?.models) ? listData.models : [])
          .filter((item) =>
            Array.isArray(item.supportedGenerationMethods) &&
            item.supportedGenerationMethods.includes("generateContent")
          )
          .map((item) => String(item.name || "").replace(/^models\//, ""))
          .filter(isVisionCapableModelName);
        cacheAvailableModels(key, modelNames);

        const candidates = [
          ...modelNames,
          "gemini-2.5-flash-lite",
          "gemini-2.5-flash",
          "gemini-2.0-flash",
          "gemini-2.5-pro"
        ].filter((name, index, names) => names.indexOf(name) === index);

        for (const modelName of candidates) {
          const generateController = new AbortController();
          const generateTimeout = setTimeout(() => generateController.abort(), 30000);
          const response = await net.fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": key
              },
              body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: "Reply only: OK" }] }],
                generationConfig: {
                  temperature: 0,
                  maxOutputTokens: 8
                }
              }),
              signal: generateController.signal
            }
          );
          clearTimeout(generateTimeout);
          const data = await response.json();
          if (response.ok) {
            return {
              success: true,
              activeKeyIndex: keyIndex,
              modelUsed: modelName,
              modelCount: modelNames.length
            };
          }

          const errorText = String(data?.error?.message || `HTTP ${response.status}`);
          if (!/not found|not available|unsupported|not supported|does not exist/i.test(errorText)) {
            return {
              success: false,
              error: `Key #${keyIndex + 1}: Google AI Studio không xử lý được yêu cầu: ${errorText}`,
              activeKeyIndex: keyIndex
            };
          }
        }

        return {
          success: false,
          error: `Key #${keyIndex + 1}: API key hợp lệ nhưng Google AI Studio không có model hỗ trợ nội dung phù hợp.`,
          activeKeyIndex: keyIndex
        };
      } catch (error) {
        return {
          success: false,
          error: `Key #${keyIndex + 1}: ${error?.name === "AbortError" ? "Google AI Studio không phản hồi trong 30 giây." : error.message}`,
          activeKeyIndex: keyIndex
        };
      }
    }

    return { success: false, error: "Không có Google AI Studio API key hợp lệ." };
  }

  if (request.action === "QUIZPEEK_SOLVE") {
    const apiKeys = Array.isArray(request.apiKeys)
      ? request.apiKeys.map((key) => String(key || "").trim()).filter(Boolean)
      : [];
    if (apiKeys.length === 0) {
      return { success: false, error: "Chưa nhập Google AI Studio API key nào." };
    }
    const requestedModel = String(request.model || "");
    const preferredModel = GEMINI_MODELS.has(requestedModel) ? requestedModel : DEFAULT_GEMINI_MODEL;
    const startIndex = ((Number(request.startKeyIndex) || 0) % apiKeys.length + apiKeys.length) % apiKeys.length;
    const parts = [{ text: String(request.prompt || "") }];
    for (const image of Array.isArray(request.images) ? request.images : []) {
      if (image && image.base64) {
        parts.push({
          inlineData: {
            mimeType: image.mimeType || "image/png",
            data: image.base64
          }
        });
      }
    }

    let lastError = "Không thể kết nối Google AI Studio";
    let rotatedCount = 0;
    let retryCount = 0;
    const maxTransientAttempts = 2;
    const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const staticCandidates = [
      "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.5-pro"
    ];
    const availableCandidates = getCachedAvailableModels(apiKeys[startIndex]);
    const prioritizedCandidates = [...availableCandidates]
      .sort((a, b) => getModelSpeedRank(a) - getModelSpeedRank(b))
      .slice(0, 3);
    const orderedCandidates = [
      ...(preferredModel !== DEFAULT_GEMINI_MODEL ? [preferredModel] : []),
      ...prioritizedCandidates,
      ...staticCandidates
    ].filter((name, index, names) => names.indexOf(name) === index);

    for (let offset = 0; offset < apiKeys.length; offset += 1) {
      const keyIndex = (startIndex + offset) % apiKeys.length;
      let tryNextKey = false;

      for (const candidateModel of orderedCandidates) {
        if (tryNextKey) break;
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`;

        for (let attempt = 0; attempt < maxTransientAttempts; attempt += 1) {
          let timeout;
          try {
            const controller = new AbortController();
            timeout = setTimeout(() => controller.abort(), 30000);
            const response = await net.fetch(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKeys[keyIndex]
              },
              body: JSON.stringify({
                contents: [{ role: "user", parts }],
                generationConfig: {
                  temperature: 0,
                  responseMimeType: "application/json",
                  maxOutputTokens: 1024
                }
              }),
              signal: controller.signal
            });
            const data = await response.json();
            clearTimeout(timeout);
            if (response.ok) {
              return {
                success: true,
                rawText: data?.candidates?.[0]?.content?.parts?.[0]?.text || "",
                activeKeyIndex: keyIndex,
                rotatedCount,
                retryCount,
                modelUsed: candidateModel
              };
            }

            lastError = `Key #${keyIndex + 1}: ${data?.error?.message || `HTTP ${response.status}`}`;
            if (response.status === 429 || response.status === 403) {
              rotatedCount += 1;
              tryNextKey = true;
              break;
            }

            const modelUnavailable =
              response.status === 404 ||
              /not found|not available|unsupported|not supported|does not exist/i.test(lastError);
            if (modelUnavailable) break;

            const isTransientServerError = [500, 502, 503, 504].includes(response.status);
            if (!isTransientServerError) {
              return { success: false, error: lastError, activeKeyIndex: keyIndex, rotatedCount };
            }

            if (attempt + 1 < maxTransientAttempts) {
              retryCount += 1;
              await wait(500 * (attempt + 1));
              continue;
            }

            rotatedCount += 1;
            tryNextKey = true;
            break;
          } catch (error) {
            clearTimeout(timeout);
            lastError = `Key #${keyIndex + 1}: ${
              error?.name === "AbortError"
                ? "Google AI Studio không phản hồi trong 30 giây (kiểm tra mạng, proxy hoặc firewall)"
                : error.message
            }`;
            if (attempt + 1 < maxTransientAttempts) {
              retryCount += 1;
              await wait(500 * (attempt + 1));
              continue;
            }

            rotatedCount += 1;
            tryNextKey = true;
            break;
          }
        }
      }
    }

    const retryMessage = retryCount > 0
      ? `; Google AI Studio tạm thời quá tải/kết nối không ổn định, đã tự thử lại ${retryCount} lần`
      : "";
    return {
      success: false,
      error: `Tất cả ${apiKeys.length} API key đều hết lượt/lỗi (${lastError}${retryMessage})`,
      activeKeyIndex: startIndex,
      rotatedCount
    };
  }

  throw new Error(`Tác vụ không được hỗ trợ: ${request.action}`);
}

ipcMain.handle("clickmate:message", (_event, request) => sendDesktopMessage(request));
ipcMain.handle("clickmate:storage-get", async (_event, keys) => {
  const state = await readState();
  const requestedKeys = Array.isArray(keys) ? keys : [keys];
  return Object.fromEntries(requestedKeys.map((key) => [key, state[key]]));
});
ipcMain.handle("clickmate:storage-set", (_event, values) => writeState(values));

function layoutSidebar() {
  if (!mainWindow || mainWindow.isDestroyed() || !sidebarView) return;
  const { width, height } = mainWindow.getContentBounds();
  const cssWidth = sidebarCollapsed
    ? 48
    : Math.min(400, Math.max(48, Math.floor((width / 0.8) * 0.4)));
  sidebarView.setBounds({ x: 0, y: 0, width: Math.round(cssWidth * 0.8), height });
}

async function applySidebarFields(fields) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) {
    return false;
  }
  const entries = Array.from(fields.entries());
  if (entries.length === 0) return true;

  const applied = await mainWindow.webContents.executeJavaScript(`
    (() => {
      const panel = document.getElementById("ka-clickmate-panel");
      if (!panel || panel.dataset.sidebarReady !== "true") return false;
      const fields = ${JSON.stringify(entries)};
      for (const [id, value] of fields) {
        const element = document.getElementById(id);
        if (!element) continue;
        element.value = value;
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return true;
    })()
  `);
  if (applied) {
    for (const [id] of entries) pendingSidebarFields.delete(id);
  }
  return applied;
}

async function handleSidebarMessage(event, request) {
  if (!sidebarView || event.sender !== sidebarView.webContents) {
    throw new Error("Nguồn gửi yêu cầu sidebar không hợp lệ.");
  }
  if (!request || typeof request.type !== "string") {
    throw new Error("Yêu cầu sidebar không hợp lệ.");
  }

  if (request.type === "get-state") {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.webContents.isLoading()
    ) {
      return { ready: false, collapsed: sidebarCollapsed };
    }
    await applySidebarFields(pendingSidebarFields);
    const pageState = await mainWindow.webContents.executeJavaScript(`
      (() => {
        const panel = document.getElementById("ka-clickmate-panel");
        if (!panel || panel.dataset.sidebarReady !== "true") return { ready: false };
        const value = (id) => document.getElementById(id)?.value || "";
        const status = document.getElementById("ka-status-display");
        const start = document.getElementById("ka-btn-start");
        const test = document.getElementById("ka-test-quizpeek");
        return {
          ready: true,
          fields: {
            "ka-quizpeek-keys": value("ka-quizpeek-keys"),
            "ka-pinned-url": value("ka-pinned-url"),
            "ka-accounts-input": value("ka-accounts-input"),
            "ka-wait-sec": value("ka-wait-sec"),
            "ka-start-idx": value("ka-start-idx")
          },
          status: status?.textContent?.trim() || "Sẵn sàng",
          running: start?.style.display === "none",
          testButtonText: test?.textContent || "Kiểm tra kết nối AI",
          testButtonDisabled: Boolean(test?.disabled)
        };
      })()
    `);
    return { ...pageState, collapsed: sidebarCollapsed };
  }

  if (request.type === "set-field") {
    const id = String(request.id || "");
    if (!SIDEBAR_FIELD_IDS.has(id)) throw new Error("Trường sidebar không được phép.");
    pendingSidebarFields.set(id, String(request.value || ""));
    const ready = await applySidebarFields(new Map([[id, String(request.value || "")]]));
    return { success: true, ready };
  }

  if (request.type === "click") {
    const id = String(request.id || "");
    if (!SIDEBAR_BUTTON_IDS.has(id)) throw new Error("Nút sidebar không được phép.");
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.webContents.isLoading()
    ) {
      return { success: false, ready: false };
    }
    const clicked = await mainWindow.webContents.executeJavaScript(`
      (() => {
        const panel = document.getElementById("ka-clickmate-panel");
        const button = document.getElementById(${JSON.stringify(id)});
        if (!panel || panel.dataset.sidebarReady !== "true" || !button || button.disabled) {
          return false;
        }
        button.click();
        return true;
      })()
    `);
    return { success: clicked, ready: true };
  }

  if (request.type === "toggle-collapsed") {
    sidebarCollapsed = !sidebarCollapsed;
    layoutSidebar();
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isLoading()
    ) {
      await mainWindow.webContents.executeJavaScript(`
        (() => {
          const collapsed = ${JSON.stringify(sidebarCollapsed)};
          document.body.classList.toggle("ka-clickmate-collapsed", collapsed);
          const body = document.getElementById("ka-panel-body");
          const toggle = document.getElementById("ka-toggle-min");
          if (body) body.style.display = collapsed ? "none" : "block";
          if (toggle) {
            toggle.textContent = collapsed ? "›" : "—";
            toggle.title = collapsed ? "Mở thanh ClickMate" : "Thu gọn thanh ClickMate";
          }
        })()
      `);
    }
    return { collapsed: sidebarCollapsed };
  }

  throw new Error(`Tác vụ sidebar không được hỗ trợ: ${request.type}`);
}

ipcMain.handle("clickmate:sidebar-message", handleSidebarMessage);
ipcMain.on("clickmate:page-ready", async (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  try {
    await mainWindow.webContents.executeJavaScript(`
      (() => {
        const collapsed = ${JSON.stringify(sidebarCollapsed)};
        document.body.classList.toggle("ka-clickmate-collapsed", collapsed);
        const body = document.getElementById("ka-panel-body");
        const toggle = document.getElementById("ka-toggle-min");
        if (body) body.style.display = collapsed ? "none" : "block";
        if (toggle) toggle.textContent = collapsed ? "›" : "—";
      })()
    `);
    await applySidebarFields(pendingSidebarFields);
  } catch (error) {
    console.error("Không thể đồng bộ thanh ClickMate với trang Khan Academy:", error);
  }
});

ipcMain.handle("clickmate:drag-mouse", async (event, request) => {
  const webContents = event.sender;
  if (!isKhanAcademyUrl(webContents.getURL())) {
    throw new Error("Chỉ cho phép kéo chuột trên Khan Academy.");
  }

  const from = request?.from;
  const to = request?.to;
  const isValidPoint = (point) =>
    Number.isFinite(point?.x) &&
    Number.isFinite(point?.y) &&
    point.x >= 0 &&
    point.y >= 0 &&
    point.x <= 10000 &&
    point.y <= 10000;
  if (!isValidPoint(from) || !isValidPoint(to)) {
    throw new Error("Tọa độ kéo chuột không hợp lệ.");
  }

  const ownerWindow = BrowserWindow.fromWebContents(webContents);
  if (!ownerWindow?.isFocused()) {
    throw new Error("Hãy đưa cửa sổ Khan ClickMate lên trước khi kéo.");
  }

  const cdp = webContents.debugger;
  if (cdp.isAttached()) {
    throw new Error("Một công cụ khác đang điều khiển cửa sổ; hãy đóng DevTools rồi thử lại.");
  }

  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const sendMouse = (type, x, y, buttons) => cdp.sendCommand("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button: type === "mouseMoved" && buttons === 0 ? "none" : "left",
    buttons,
    clickCount: 1
  });
  let pressed = false;
  let currentX = from.x;
  let currentY = from.y;
  cdp.attach("1.3");
  try {
    await sendMouse("mouseMoved", from.x, from.y, 0);
    await sendMouse("mousePressed", from.x, from.y, 1);
    pressed = true;
    await wait(60);

    for (let step = 1; step <= 20; step += 1) {
      const ratio = step / 20;
      currentX = from.x + (to.x - from.x) * ratio;
      currentY = from.y + (to.y - from.y) * ratio;
      await sendMouse("mouseMoved", currentX, currentY, 1);
      await wait(20);
    }

    await sendMouse("mouseReleased", to.x, to.y, 0);
    pressed = false;
    await wait(100);
    return { success: true };
  } catch (error) {
    if (pressed && !webContents.isDestroyed()) await sendMouse("mouseReleased", currentX, currentY, 0);
    throw error;
  } finally {
    if (cdp.isAttached()) cdp.detach();
  }
});

ipcMain.handle("clickmate:click-mouse", async (event, point) => {
  const webContents = event.sender;
  if (!isKhanAcademyUrl(webContents.getURL())) {
    throw new Error("Chỉ cho phép bấm chuột thật trên Khan Academy.");
  }

  const isValidPoint = (value) =>
    Number.isFinite(value?.x) &&
    Number.isFinite(value?.y) &&
    value.x >= 0 &&
    value.y >= 0 &&
    value.x <= 10000 &&
    value.y <= 10000;
  if (!isValidPoint(point)) {
    throw new Error("Tọa độ bấm chuột không hợp lệ.");
  }

  const ownerWindow = BrowserWindow.fromWebContents(webContents);
  if (!ownerWindow?.isFocused()) {
    throw new Error("Hãy đưa cửa sổ Khan ClickMate lên trước khi bấm.");
  }

  const cdp = webContents.debugger;
  if (cdp.isAttached()) {
    throw new Error("Một công cụ khác đang điều khiển cửa sổ; hãy đóng DevTools rồi thử lại.");
  }

  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const sendMouse = (type, button, buttons) => cdp.sendCommand("Input.dispatchMouseEvent", {
    type,
    x: point.x,
    y: point.y,
    button,
    buttons,
    clickCount: 1
  });
  let pressed = false;
  let attached = false;
  try {
    cdp.attach("1.3");
    attached = true;
    await sendMouse("mouseMoved", "none", 0);
    await wait(40);
    await sendMouse("mousePressed", "left", 1);
    pressed = true;
    await wait(60);
    await sendMouse("mouseReleased", "left", 0);
    pressed = false;
    await wait(100);
    return { success: true };
  } finally {
    if (pressed && !webContents.isDestroyed()) {
      await sendMouse("mouseReleased", "left", 0);
    }
    if (attached && cdp.isAttached()) cdp.detach();
  }
});

async function createWindow() {
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 650,
    title: "Khan Academy ClickMate",
    icon: path.join(__dirname, "assets", "app.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      zoomFactor: 0.8
    }
  });
  mainWindow = window;
  sidebarCollapsed = false;
  sidebarView = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  sidebarView.webContents.setZoomFactor(0.8);
  window.addBrowserView(sidebarView);
  layoutSidebar();
  sidebarView.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  sidebarView.webContents.loadFile(path.join(__dirname, "sidebar.html")).catch((error) => {
    console.error("Không thể mở thanh ClickMate độc lập:", error);
  });
  window.on("resize", layoutSidebar);
  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
      sidebarView = null;
      pendingSidebarFields.clear();
    }
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (!isKhanAcademyUrl(url)) {
      event.preventDefault();
      return;
    }

    const localizedUrl = normalizeKhanAcademyUrl(url);
    if (new URL(localizedUrl).hostname !== new URL(url).hostname) {
      event.preventDefault();
      window.loadURL(localizedUrl).catch((error) => {
        console.error("Không thể mở giao diện tiếng Việt của Khan Academy:", error);
      });
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("did-finish-load", async () => {
    if (!isKhanAcademyUrl(window.webContents.getURL())) return;
    try {
      const [script, stylesheet] = await Promise.all([
        fs.readFile(path.join(__dirname, "content.js"), "utf8"),
        fs.readFile(path.join(__dirname, "styles.css"), "utf8")
      ]);
      await window.webContents.insertCSS(stylesheet);
      await window.webContents.executeJavaScript(`(0, eval)(${JSON.stringify(script)});`);
    } catch (error) {
      console.error("Không thể nạp ClickMate:", error);
    }
  });

  await window.loadURL(KHAN_ACADEMY_URL);
}

function checkForAppUpdates() {
  if (!app.isPackaged || updateCheckInProgress) return;
  updateCheckInProgress = true;
  autoUpdater.checkForUpdates()
    .catch((error) => {
      console.error("Không thể kiểm tra bản cập nhật Khan ClickMate:", error);
    })
    .finally(() => {
      updateCheckInProgress = false;
    });
}

function configureAutoUpdates() {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", (error) => {
    console.error("Lỗi trình cập nhật Khan ClickMate:", error);
  });
  autoUpdater.on("update-downloaded", async (info) => {
    const version = info.version || "mới";
    try {
      const options = {
        type: "info",
        title: "Khan ClickMate đã sẵn sàng cập nhật",
        message: `Đã tải phiên bản ${version}. Khởi động lại ứng dụng để hoàn tất cập nhật.`,
        buttons: ["Khởi động lại và cập nhật", "Để sau"],
        defaultId: 0,
        cancelId: 1
      };
      const result = mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, options)
        : await dialog.showMessageBox(options);
      if (result.response === 0) autoUpdater.quitAndInstall();
    } catch (error) {
      console.error("Không thể hiển thị thông báo cập nhật:", error);
    }
  });

  checkForAppUpdates();
  const updateCheckTimer = setInterval(checkForAppUpdates, 6 * 60 * 60 * 1000);
  updateCheckTimer.unref();
}

app.whenReady().then(() => {
  configureAutoUpdates();
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["https://*.khanacademy.org/*"] },
    (details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8"
        }
      });
    }
  );
  return createWindow();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
