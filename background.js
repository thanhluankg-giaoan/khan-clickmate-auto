function isKhanAcademyUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /(^|\.)khanacademy\.org$/i.test(url.hostname);
  } catch {
    return false;
  }
}

const aiStudioModelCache = new Map();
const AI_STUDIO_MODEL_CACHE_MS = 30 * 60 * 1000;

function getModelSpeedRank(name) {
  const normalized = String(name || "").toLowerCase();
  if (/flash/.test(normalized) && !/lite/.test(normalized)) return 0;
  if (/flash.*lite|lite.*flash/.test(normalized)) return 1;
  if (/pro/.test(normalized)) return 2;
  return 3;
}

async function getAIStudioModels(apiKey, signal) {
  const cached = aiStudioModelCache.get(apiKey);
  if (cached && Date.now() - cached.cachedAt < AI_STUDIO_MODEL_CACHE_MS) {
    return cached.models;
  }

  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
    headers: { "x-goog-api-key": apiKey },
    signal
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || `HTTP ${response.status}`);
  }

  const models = (Array.isArray(data?.models) ? data.models : [])
    .filter((entry) =>
      Array.isArray(entry.supportedGenerationMethods) &&
      entry.supportedGenerationMethods.includes("generateContent")
    )
    .map((entry) => String(entry.name || "").replace(/^models\//, ""))
    .filter((name) =>
      /^gemini/i.test(name) &&
      !/(tts|embedding|aqa|bidi|imagen|veo|image-generation|video)/i.test(name)
    )
    .sort((a, b) => getModelSpeedRank(a) - getModelSpeedRank(b));

  if (aiStudioModelCache.size >= 32) {
    aiStudioModelCache.delete(aiStudioModelCache.keys().next().value);
  }
  aiStudioModelCache.set(apiKey, { cachedAt: Date.now(), models });
  return models;
}

function callDebugger(target, method, parameters) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand(target, method, parameters, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result);
    });
  });
}

function attachDebugger(target) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach(target, "1.3", () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

function detachDebugger(target) {
  return new Promise((resolve, reject) => {
    chrome.debugger.detach(target, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function dragWithDebugger(tabId, from, to) {
  const target = { tabId };
  let attached = false;
  let pressed = false;
  let currentX = from.x;
  let currentY = from.y;
  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const dispatch = (type, x, y, buttons) => callDebugger(
    target,
    "Input.dispatchMouseEvent",
    {
      type,
      x,
      y,
      button: type === "mouseMoved" && buttons === 0 ? "none" : "left",
      buttons,
      clickCount: 1
    }
  );

  try {
    await attachDebugger(target);
    attached = true;
    await dispatch("mouseMoved", from.x, from.y, 0);
    await dispatch("mousePressed", from.x, from.y, 1);
    pressed = true;
    await wait(60);

    for (let step = 1; step <= 20; step += 1) {
      const ratio = step / 20;
      currentX = from.x + (to.x - from.x) * ratio;
      currentY = from.y + (to.y - from.y) * ratio;
      await dispatch("mouseMoved", currentX, currentY, 1);
      await wait(20);
    }

    await dispatch("mouseReleased", to.x, to.y, 0);
    pressed = false;
    await wait(100);
    return { success: true };
  } catch (error) {
    if (pressed) {
      await dispatch("mouseReleased", currentX, currentY, 0);
    }
    throw error;
  } finally {
    if (attached) await detachDebugger(target);
  }
}

async function clickWithDebugger(tabId, point) {
  const target = { tabId };
  let attached = false;
  let pressed = false;
  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const dispatch = (type, button, buttons) => callDebugger(
    target,
    "Input.dispatchMouseEvent",
    {
      type,
      x: point.x,
      y: point.y,
      button,
      buttons,
      clickCount: 1
    }
  );

  try {
    await attachDebugger(target);
    attached = true;
    await dispatch("mouseMoved", "none", 0);
    await wait(40);
    await dispatch("mousePressed", "left", 1);
    pressed = true;
    await wait(60);
    await dispatch("mouseReleased", "left", 0);
    pressed = false;
    await wait(100);
    return { success: true };
  } finally {
    if (pressed) await dispatch("mouseReleased", "left", 0);
    if (attached) await detachDebugger(target);
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "CLICK_MOUSE") {
    const tabId = sender.tab?.id;
    const point = { x: request.x, y: request.y };
    const isValidPoint =
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      point.x >= 0 &&
      point.y >= 0 &&
      point.x <= 10000 &&
      point.y <= 10000;
    if (!Number.isInteger(tabId) || !isKhanAcademyUrl(sender.url || sender.tab?.url)) {
      sendResponse({ success: false, error: "Chỉ cho phép bấm chuột thật trên Khan Academy." });
      return false;
    }
    if (!isValidPoint) {
      sendResponse({ success: false, error: "Tọa độ bấm chuột không hợp lệ." });
      return false;
    }

    clickWithDebugger(tabId, point)
      .then(sendResponse)
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (request.action === "DRAG_MOUSE") {
    const tabId = sender.tab?.id;
    const from = request.from;
    const to = request.to;
    const isValidPoint = (point) =>
      Number.isFinite(point?.x) &&
      Number.isFinite(point?.y) &&
      point.x >= 0 &&
      point.y >= 0 &&
      point.x <= 10000 &&
      point.y <= 10000;
    if (!Number.isInteger(tabId) || !isKhanAcademyUrl(sender.url || sender.tab?.url)) {
      sendResponse({ success: false, error: "Chỉ cho phép kéo chuột trên Khan Academy." });
      return false;
    }
    if (!isValidPoint(from) || !isValidPoint(to)) {
      sendResponse({ success: false, error: "Tọa độ kéo chuột không hợp lệ." });
      return false;
    }

    dragWithDebugger(tabId, from, to)
      .then(sendResponse)
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  // 1. Xóa toàn bộ cookie của khanacademy.org
  if (request.action === "CLEAR_KA_SESSION") {
    chrome.cookies.getAll({ domain: "khanacademy.org" }, (cookies) => {
      let pending = cookies.length;
      if (pending === 0) {
        sendResponse({ success: true });
        return;
      }
      cookies.forEach((cookie) => {
        const protocol = cookie.secure ? "https:" : "http:";
        const cleanDomain = cookie.domain.replace(/^\./, "");
        const cookieUrl = `${protocol}//${cleanDomain}${cookie.path}`;
        chrome.cookies.remove({ url: cookieUrl, name: cookie.name }, () => {
          pending--;
          if (pending === 0) sendResponse({ success: true });
        });
      });
    });
    return true;
  }

  // 2. Kiểm tra phiên đăng nhập (KAAS / KAID)
  if (request.action === "CHECK_KA_AUTH") {
    chrome.cookies.getAll({ domain: "khanacademy.org" }, (cookies) => {
      const hasSession = cookies.some(
        (c) => (c.name === "KAAS" || c.name === "KAID") && c.value && c.value.length > 5
      );
      sendResponse({ isLoggedIn: hasSession });
    });
    return true;
  }

  // 3. Tải ảnh từ URL sang base64 để tránh lỗi CORS
  if (request.action === "FETCH_IMAGE_BASE64") {
    fetch(request.url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const reader = new FileReader();
        reader.onloadend = () => {
          const base64 = String(reader.result || "").split(",")[1] || "";
          sendResponse({
            success: true,
            mimeType: blob.type || "image/png",
            base64
          });
        };
        reader.readAsDataURL(blob);
      })
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === "QUIZPEEK_TEST_CONNECTION") {
    const apiKeys = Array.isArray(request.apiKeys)
      ? request.apiKeys.map((key) => String(key || "").trim()).filter(Boolean)
      : [];
    if (apiKeys.length === 0) {
      sendResponse({ success: false, error: "Chưa nhập Google AI Studio API key nào." });
      return false;
    }

    (async () => {
      let lastError = "Không tìm thấy model AI khả dụng.";
      for (let keyIndex = 0; keyIndex < apiKeys.length; keyIndex += 1) {
        try {
          const listController = new AbortController();
          const listTimeout = setTimeout(() => listController.abort(), 30000);
          let models;
          try {
            models = await getAIStudioModels(apiKeys[keyIndex], listController.signal);
          } finally {
            clearTimeout(listTimeout);
          }
          for (const modelName of models.slice(0, 4)) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 30000);
            try {
              const response = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "x-goog-api-key": apiKeys[keyIndex]
                  },
                  body: JSON.stringify({
                    contents: [{ role: "user", parts: [{ text: "Reply only: OK" }] }],
                    generationConfig: { temperature: 0, maxOutputTokens: 8 }
                  }),
                  signal: controller.signal
                }
              );
              const data = await response.json();
              if (response.ok) {
                sendResponse({ success: true, activeKeyIndex: keyIndex, modelUsed: modelName });
                return;
              }

              lastError = `Key #${keyIndex + 1}: ${data?.error?.message || `HTTP ${response.status}`}`;
              if (response.status === 403 || response.status === 429) break;
              if (!/not found|not available|unsupported|not supported|does not exist/i.test(lastError)) {
                break;
              }
            } finally {
              clearTimeout(timeout);
            }
          }
        } catch (error) {
          lastError = `Key #${keyIndex + 1}: ${error?.name === "AbortError" ? "Hết thời gian chờ Google AI Studio." : error.message}`;
        }
      }

      sendResponse({ success: false, error: lastError });
    })();
    return true;
  }

  // 4. Gửi yêu cầu QuizPeek tới Google AI Studio và xoay key khi hết quota
  if (request.action === "QUIZPEEK_SOLVE") {
    const {
      apiKeys = [],
      startKeyIndex = 0,
      prompt,
      images = []
    } = request;

    const validKeys = Array.isArray(apiKeys)
      ? apiKeys.map((k) => String(k || "").trim()).filter(Boolean)
      : [];

    if (validKeys.length === 0) {
      sendResponse({ success: false, error: "Chưa nhập Google AI Studio API key nào." });
      return true;
    }

    const parts = [{ text: prompt }];
    for (const img of images) {
      if (img && img.base64) {
        parts.push({
          inlineData: {
            mimeType: img.mimeType || "image/png",
            data: img.base64
          }
        });
      }
    }

    function isQuotaOrKeyRotatableError(status, msg) {
      const s = String(msg || "").toLowerCase();
      return (
        status === 429 ||
        status === 403 ||
        s.includes("quota") ||
        s.includes("rate limit") ||
        s.includes("resource_exhausted") ||
        s.includes("exhausted") ||
        s.includes("api key") ||
        s.includes("permission_denied") ||
        s.includes("billing")
      );
    }

    (async () => {
      const total = validKeys.length;
      const safeStart = ((Number(startKeyIndex) || 0) % total + total) % total;
      let lastError = "Không thể kết nối Google AI Studio";
      let rotatedCount = 0;
      const fallbackModels = [
        "gemini-2.5-flash-lite",
        "gemini-2.5-flash",
        "gemini-2.0-flash",
        "gemini-2.0-flash-lite"
      ];

      for (let offset = 0; offset < total; offset++) {
        const keyIdx = (safeStart + offset) % total;
        const currentKey = validKeys[keyIdx];
        let availableModels = [];

        try {
          const listController = new AbortController();
          const listTimeout = setTimeout(() => listController.abort(), 10000);
          try {
            availableModels = await getAIStudioModels(currentKey, listController.signal);
          } finally {
            clearTimeout(listTimeout);
          }
        } catch (error) {
          availableModels = [];
          lastError = `Key #${keyIdx + 1}: ${error?.name === "AbortError" ? "Hết thời gian lấy danh sách model từ Google AI Studio." : error.message}`;
        }

        const candidateModels = [
          ...availableModels.slice(0, 3),
          ...fallbackModels.slice(0, 2)
        ].filter(
          (name, index, names) => names.indexOf(name) === index
        );
        let rotateKey = false;

        for (const candidateModel of candidateModels) {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            candidateModel
          )}:generateContent`;
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 30000);

          try {
            const res = await fetch(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": currentKey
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
            const data = await res.json();
            clearTimeout(timeout);

            if (res.ok) {
              sendResponse({
                success: true,
                rawText: data?.candidates?.[0]?.content?.parts?.[0]?.text || "",
                activeKeyIndex: keyIdx,
                rotatedCount,
                modelUsed: candidateModel
              });
              return;
            }

            const errMsg = data?.error?.message || `HTTP ${res.status}`;
            lastError = `Key #${keyIdx + 1}: ${errMsg}`;
            if (res.status === 404 || /not found|not available|unsupported|not supported|does not exist/i.test(errMsg)) {
              continue;
            }
            if (isQuotaOrKeyRotatableError(res.status, errMsg)) {
              rotatedCount += 1;
              rotateKey = true;
              break;
            }
            sendResponse({
              success: false,
              error: lastError,
              activeKeyIndex: keyIdx,
              rotatedCount
            });
            return;
          } catch (err) {
            clearTimeout(timeout);
            lastError = `Key #${keyIdx + 1}: ${
              err?.name === "AbortError"
                ? "Google AI Studio không phản hồi trong 30 giây (kiểm tra mạng, proxy hoặc firewall)"
                : err.message
            }`;
            rotatedCount += 1;
            rotateKey = true;
            break;
          }
        }

        if (!rotateKey && availableModels.length === 0) {
          lastError = `Key #${keyIdx + 1}: Google AI Studio không cung cấp model khả dụng cho key này.`;
        }
      }

      sendResponse({
        success: false,
        error: `Tất cả ${total} API key đều hết lượt/lỗi (${lastError})`,
        activeKeyIndex: safeStart,
        rotatedCount
      });
    })();

    return true;
  }
});