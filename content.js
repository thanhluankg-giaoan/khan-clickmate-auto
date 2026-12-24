(function () {
  const initialVietnameseUrl = normalizeKhanAcademyUrl(window.location.href);
  if (initialVietnameseUrl !== window.location.href) {
    window.location.replace(initialVietnameseUrl);
    return;
  }

  if (document.getElementById("ka-clickmate-panel")) return;

  let isBusy = false;
  let resumeOnStartup = false;
  let solvedQuestionFingerprint = "";
  let currentQuestionAnswered = false;
  let retryAttemptInQuestion = 0;
  let questionTurnIndex = 0;
  let noIconWaitTicks = 0;
  let lastSolveScanAt = 0;
  let seenIconButtons = new Map(); // element -> { el, type, firstSeenAt, clicked }

  let state = {
    isRunning: false,
    step: "IDLE", // IDLE | LOGOUT | LOGIN | NAVIGATE | SOLVE | FINISH | COMPLETED
    accounts: [],
    accountsInputText: "",
    currentIndex: 0,
    startIndex: 1,
    resumeUrl: "",
    pinnedUrl: "",
    waitSeconds: 5,
    questionStartTime: null,
    loginAttempts: 0,
    quizPeekApiKeysText: "",
    quizPeekActiveKeyIndex: 0,
    panelPos: null,
    lastStatusMsg: "Sẵn sàng"
  };

  function normalizeKhanAcademyUrl(value) {
    try {
      const url = new URL(value);
      const isKhanAcademyHost =
        url.hostname === "khanacademy.org" ||
        url.hostname === "www.khanacademy.org" ||
        /^[a-z]{2}(?:-[a-z]+)?\.khanacademy\.org$/i.test(url.hostname);
      if (url.protocol === "https:" && isKhanAcademyHost) {
        url.hostname = "vi.khanacademy.org";
      }
      return url.href;
    } catch {
      return value;
    }
  }

  // --- 1. GIAO DIỆN NỔI CÓ THỂ KÉO THẢ ---
  const panel = document.createElement("div");
  panel.id = "ka-clickmate-panel";
  panel.innerHTML = `
    <div class="ka-header" id="ka-drag-header" title="Kéo để di chuyển khung">
      <span>⚡ Khan ClickMate + QuizPeek</span>
      <div style="display:flex;gap:8px;align-items:center;">
        <button id="ka-move-left" title="Chuyển sang góc trái" style="background:rgba(255,255,255,0.2);border:none;color:white;border-radius:4px;padding:2px 6px;cursor:pointer;font-size:11px;font-weight:600;">◧ Trái</button>
        <button id="ka-toggle-min" style="background:none;border:none;color:white;cursor:pointer;font-weight:bold;">—</button>
      </div>
    </div>
    <div class="ka-body" id="ka-panel-body">
      <div class="ka-group">
        <label>Google AI Studio API keys cho QuizPeek (mỗi dòng 1 key; tự lưu):</label>
        <textarea id="ka-quizpeek-keys" class="ka-textarea" style="height:42px;" placeholder="Nhập API key Google AI Studio"></textarea>
      </div>

      <div class="ka-group">
        <button id="ka-test-quizpeek" type="button" class="ka-btn" style="margin-top:8px;background:#2563eb;color:white;">Kiểm tra kết nối AI</button>
      </div>

      <div class="ka-group">
        <label>1. Link bài tập đã ghim:</label>
        <div class="ka-row">
          <input type="text" id="ka-pinned-url" class="ka-input" placeholder="Dán link bài tập hoặc bấm Ghim...">
          <button id="ka-pin-current" class="ka-btn ka-btn-secondary" style="flex:0 0 65px;">Ghim</button>
        </div>
      </div>

      <div class="ka-group">
        <label>2. Tài khoản (user|pass mỗi dòng; tự lưu):</label>
        <textarea id="ka-accounts-input" class="ka-textarea" style="height:58px;" placeholder="hocsinh01|matkhau123&#10;hocsinh02|matkhau123"></textarea>
      </div>

      <div class="ka-group ka-row">
        <div style="flex:1;">
          <label>Giây/câu:</label>
          <input type="number" id="ka-wait-sec" class="ka-input" value="5" min="1">
        </div>
        <div style="flex:1;">
          <label>Bắt đầu từ STT:</label>
          <input type="number" id="ka-start-idx" class="ka-input" value="1" min="1">
        </div>
      </div>

      <div class="ka-row">
        <button id="ka-btn-start" class="ka-btn ka-btn-primary">▶ Bắt đầu chạy</button>
        <button id="ka-btn-stop" class="ka-btn ka-btn-danger" style="display:none;">⏹ Dừng lại</button>
        <button id="ka-btn-reset" class="ka-btn ka-btn-secondary" style="flex:0 0 86px;" title="Đặt lại vị trí tài khoản về số 1">↺ Về số 1</button>
      </div>

      <div class="ka-status-box" id="ka-status-display">
        Trạng thái: <b>Sẵn sàng</b>
      </div>
    </div>
  `;
  document.body.appendChild(panel);
  const isDesktopApp = Boolean(window.kaClickMateDesktop);
  if (isDesktopApp) {
    document.body.classList.add("ka-clickmate-desktop");
  }

  function applyPanelPosition(pos) {
    if (!pos || typeof pos.left !== "number" || typeof pos.top !== "number") return;
    const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
    const clampedLeft = Math.min(Math.max(8, pos.left), maxLeft);
    const clampedTop = Math.min(Math.max(8, pos.top), maxTop);

    panel.style.left = `${clampedLeft}px`;
    panel.style.top = `${clampedTop}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
  }

  (function initDragPanel() {
    if (isDesktopApp) return;

    const dragHeader = document.getElementById("ka-drag-header");
    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;

    dragHeader.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      isDragging = true;
      const rect = panel.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      document.body.style.userSelect = "none";
    });

    document.addEventListener("mousemove", (e) => {
      if (!isDragging) return;
      const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
      const nextLeft = Math.min(Math.max(8, e.clientX - offsetX), maxLeft);
      const nextTop = Math.min(Math.max(8, e.clientY - offsetY), maxTop);
      panel.style.left = `${nextLeft}px`;
      panel.style.top = `${nextTop}px`;
    });

    document.addEventListener("mouseup", async () => {
      if (!isDragging) return;
      isDragging = false;
      document.body.style.userSelect = "";
      const rect = panel.getBoundingClientRect();
      state.panelPos = { left: Math.round(rect.left), top: Math.round(rect.top) };
      await chrome.storage.local.set({ kaClickMateState: state });
    });
  })();

  // --- 2. HÀM HỖ TRỢ ---
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const desktopBridge = window.kaClickMateDesktop;

  function parseApiKeys(rawText) {
    return String(rawText || "")
      .split(/[\n,;]+/)
      .map((k) => k.trim())
      .filter(Boolean);
  }

  function sendMsg(payload) {
    if (desktopBridge) return desktopBridge.sendMessage(payload);
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (res) => resolve(res));
    });
  }

  async function checkAuthFromBackground() {
    const res = await sendMsg({ action: "CHECK_KA_AUTH" });
    return Boolean(res && res.isLoggedIn === true);
  }

  async function clearSessionFromBackground() {
    await sendMsg({ action: "CLEAR_KA_SESSION" });
  }

  function setReactInputValue(element, value) {
    if (!element) return;
    element.focus();
    const descriptor =
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value") ||
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(element, String(value));
    } else {
      element.value = String(value);
    }
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.blur();
  }

  function findButtonByText(keywords) {
    const buttons = Array.from(document.querySelectorAll("button, a[role='button']"));
    return buttons.find((btn) => {
      if (btn.disabled || btn.offsetParent === null) return false;
      if (btn.closest("header, nav")) return false;
      const txt = `${btn.innerText || ""} ${btn.getAttribute("aria-label") || ""}`
        .trim()
        .toLowerCase();
      return keywords.some((kw) => txt.includes(kw.toLowerCase()));
    });
  }

  function findNextButtonDirect() {
    const candidates = Array.from(document.querySelectorAll(
      'button, [role="button"], [role="link"], a'
    )).filter((el) => !el.closest("header, nav, #ka-clickmate-panel") && isButtonEnabled(el));

    return candidates.find((el) => {
      const text = [
        el.innerText,
        el.textContent,
        el.getAttribute("aria-label"),
        el.getAttribute("title")
      ].filter(Boolean).join(" ").trim().toLowerCase();
      return /(?:^|[^a-z])(?:next|continue)(?:[^a-z]|$)/i.test(text)
        || /tiếp theo|tiếp tục/.test(text);
    }) || null;
  }

  let lastCookieConsentClickAt = 0;

  function acceptAllCookiesIfPrompted() {
    if (Date.now() - lastCookieConsentClickAt < 2000) return;

    const acceptLabels = new Set([
      "accept all cookies",
      "chấp nhận tất cả cookie",
      "chấp nhận tất cả các cookie"
    ]);
    const acceptButton = Array.from(
      document.querySelectorAll(
        'button, [role="button"], input[type="button"], input[type="submit"]'
      )
    ).find((button) => {
      if (button.disabled || button.offsetParent === null) return false;
      const label = String(
        button.innerText || button.value || button.getAttribute("aria-label") || ""
      )
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
      return acceptLabels.has(label);
    });

    if (acceptButton) {
      lastCookieConsentClickAt = Date.now();
      acceptButton.click();
    }
  }

  function saveState() {
    if (desktopBridge) return desktopBridge.storageSet({ kaClickMateState: state });
    return chrome.storage.local.set({ kaClickMateState: state });
  }

  let draftSaveTimer = null;

  function scheduleDraftSave() {
    if (draftSaveTimer) clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(() => {
      draftSaveTimer = null;
      saveState().catch((err) => {
        state.lastStatusMsg = `Không thể lưu dữ liệu: ${err.message}`;
        updateUI();
      });
    }, 400);
  }

  function updateUI() {
    const keysInput = document.getElementById("ka-quizpeek-keys");
    if (keysInput && document.activeElement !== keysInput) {
      const savedKeys = state.quizPeekApiKeysText || "";
      if (keysInput.value !== savedKeys) keysInput.value = savedKeys;
    }

    const pinnedInput = document.getElementById("ka-pinned-url");
    if (document.activeElement !== pinnedInput) {
      pinnedInput.value = state.pinnedUrl || "";
    }

    const waitInput = document.getElementById("ka-wait-sec");
    if (waitInput && document.activeElement !== waitInput) {
      const savedWaitSeconds = String(state.waitSeconds || 5);
      if (waitInput.value !== savedWaitSeconds) waitInput.value = savedWaitSeconds;
    }

    const accInput = document.getElementById("ka-accounts-input");
    if (accInput && document.activeElement !== accInput) {
      const savedAccounts =
        typeof state.accountsInputText === "string"
          ? state.accountsInputText
          : state.accounts.map((account) => `${account.user}|${account.pass}`).join("\n");
      if (accInput.value !== savedAccounts) accInput.value = savedAccounts;
    }

    const startIndexInput = document.getElementById("ka-start-idx");
    if (startIndexInput && document.activeElement !== startIndexInput) {
      const savedStartIndex = String(state.startIndex || state.currentIndex + 1);
      if (startIndexInput.value !== savedStartIndex) startIndexInput.value = savedStartIndex;
    }

    const btnStart = document.getElementById("ka-btn-start");
    const btnStop = document.getElementById("ka-btn-stop");
    const statusBox = document.getElementById("ka-status-display");
    const keyList = parseApiKeys(state.quizPeekApiKeysText);
    const keyInfo =
      keyList.length > 0
        ? `Key: <b>#${((state.quizPeekActiveKeyIndex || 0) % keyList.length) + 1}/${keyList.length}</b>`
        : `Key: <b>Chưa nhập</b>`;

    if (state.isRunning) {
      btnStart.style.display = "none";
      btnStop.style.display = "block";
      const curAcc = state.accounts[state.currentIndex];
      let timerText = "";
      if (state.step === "SOLVE" && state.questionStartTime) {
        const elapsed = Math.floor((Date.now() - state.questionStartTime) / 1000);
        const remain = Math.max(0, state.waitSeconds - elapsed);
        timerText = `<br>Đếm ngược câu hỏi: <span class="ka-timer-badge">${remain}s</span>`;
      }
      statusBox.innerHTML = `
        Học sinh: <b>${state.currentIndex + 1}/${state.accounts.length}</b> (${curAcc ? curAcc.user : ""}) · ${keyInfo}<br>
        Bước: <b>${state.step}</b> — ${state.lastStatusMsg}${timerText}
      `;
    } else {
      btnStart.style.display = "block";
      btnStop.style.display = "none";
      statusBox.innerHTML = `${keyInfo} · Trạng thái: <b>${state.lastStatusMsg}</b>`;
    }
  }

  // --- 3. NHẬN DẠNG CÁC NÚT BIỂU TƯỢNG (1.png, 2.png, 3.png, 5.png) ---
  function isButtonEnabled(el) {
    if (!el || el.disabled || el.offsetParent === null) return false;
    if (el.getAttribute("aria-disabled") === "true") return false;
    const style = window.getComputedStyle(el);
    if (style.pointerEvents === "none" || parseFloat(style.opacity || "1") < 0.35) {
      return false;
    }
    return true;
  }

  function getClickableActionTarget(el) {
    if (!el) return null;
    if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") return el;
    const parentBtn = el.closest("button, [role='button']");
    if (parentBtn) return parentBtn;
    const rect = el.getBoundingClientRect();
    if (rect.width >= 24 && rect.height >= 24) return el;
    return null;
  }

  function getActionButtonLabelText(target) {
    const labels = [
      target.innerText,
      target.getAttribute("aria-label"),
      target.getAttribute("title")
    ];
    const labelledBy = (target.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean);
    for (const id of labelledBy) {
      labels.push(document.getElementById(id)?.innerText || document.getElementById(id)?.textContent);
    }

    const svg = target.querySelector("svg");
    if (svg) {
      labels.push(svg.getAttribute("aria-label"), svg.getAttribute("title"));
      labels.push(...Array.from(svg.querySelectorAll("title")).map((el) => el.textContent));
    }

    let ancestor = target.parentElement;
    for (let depth = 0; ancestor && depth < 2; depth += 1, ancestor = ancestor.parentElement) {
      const text = (ancestor.innerText || ancestor.textContent || "").trim();
      if (
        text.length <= 60 &&
        /xem lại|xem lai|giao bài|giao bai|review|assign/i.test(text)
      ) {
        labels.push(text);
        break;
      }
    }

    return labels.filter(Boolean).join(" ").replace(/\s+/g, " ").trim().toLowerCase();
  }

  /**
   * Trả về:
   * - "CHECK_RESULT" : nút Kiểm tra kết quả (1.png - ô vuông có dấu tích / chữ "Kiểm tra kết quả")
   * - "NEXT_ARROW"   : nút Tiếp theo (2.png - mũi tên phải / chữ "Tiếp theo")
   * - "REVIEW_ASSIGN": nút Xem lại và giao bài (3.png - kính lúp + dòng / chữ "Xem lại và giao...")
   * - null           : không phải nút thao tác hợp lệ
   */
  function classifyActionButton(el) {
    const target = getClickableActionTarget(el);
    if (!target || target.closest("#ka-clickmate-panel")) return null;
    if (target.offsetParent === null) return null;

    if (
      target.closest(
        "header, nav, [data-testid*='header'], [data-testid*='streak'], [data-testid*='diamond'], [data-testid*='energy']"
      )
    ) {
      return null;
    }

    // Tìm nhãn chữ nằm trong nút hoặc ngay cạnh/dưới cụm nút (như "Kiểm tra kết quả", "Tiếp theo", "Xem lại và giao...")
    const ownText = (target.innerText || target.getAttribute("aria-label") || "").trim().toLowerCase();
    const labelText = getActionButtonLabelText(target);
    const normalizedLabel = normalizeDropdownText(labelText);
    const rect = target.getBoundingClientRect();

    if (/^\d+$/.test(ownText)) return null;
    if (/\b(ve|draw|pencil|eraser|undo|redo)\b/.test(normalizedLabel)) return null;
    if (
      rect.left > window.innerWidth - 90 &&
      rect.top < window.innerHeight * 0.65
    ) {
      return null;
    }

    if (
      labelText.includes("xem lại và giao") ||
      labelText.includes("xem lại") ||
      labelText.includes("giao bài") ||
      labelText.includes("review")
    ) {
      return "REVIEW_ASSIGN";
    }

    if (
      labelText.includes("kiểm tra kết quả") ||
      labelText.includes("kiểm tra") ||
      labelText.includes("check")
    ) {
      return "CHECK_RESULT";
    }

    if (
      labelText.includes("tiếp theo") ||
      labelText.includes("tiếp tục") ||
      labelText.includes("next") ||
      labelText.includes("continue")
    ) {
      return "NEXT_ARROW";
    }

    if (rect.width < 22 || rect.height < 22 || rect.width > 160 || rect.height > 160) {
      return null;
    }

    const svg = target.querySelector("svg") ||
      target.closest("div, li, section")?.querySelector("svg");
    if (svg) {
      const hasCircle = svg.querySelectorAll("circle, ellipse").length > 0;
      const lines = Array.from(svg.querySelectorAll("line"));
      const paths = Array.from(svg.querySelectorAll("path, polyline, polygon, rect"));
      const hasRect = svg.querySelectorAll("rect").length > 0;

      const combinedD = paths.map((p) => p.getAttribute("d") || "").join(" ");
      const hasCheckLikePath =
        combinedD.includes("l") || combinedD.includes("L") || combinedD.includes("✓");
      if (hasRect && (hasCheckLikePath || lines.length >= 1 || paths.length >= 1)) {
        return "CHECK_RESULT";
      }

      if (!hasCircle && !hasRect && (lines.length >= 1 || paths.length === 1 || paths.length === 2)) {
        const dStr = paths.map((p) => p.getAttribute("d") || "").join(" ");
        if (lines.length >= 1 || (paths.length <= 2 && dStr.length > 0 && dStr.length < 220)) {
          return "NEXT_ARROW";
        }
      }
    }

    return null;
  }

  function scanActionButtons(allowedTypes = null) {
    const candidates = Array.from(
      document.querySelectorAll("button, [role='button'], svg")
    );
    const activeTargets = new Set();
    const now = Date.now();

    for (const raw of candidates) {
      const type = classifyActionButton(raw);
      if (!type) continue;
      const target = getClickableActionTarget(raw);
      if (!target) continue;

      activeTargets.add(target);
      if (!seenIconButtons.has(target)) {
        seenIconButtons.set(target, {
          el: target,
          type,
          firstSeenAt: now,
          clicked: false
        });
      } else {
        seenIconButtons.get(target).type = type;
      }
    }

    for (const [el] of seenIconButtons.entries()) {
      if (!activeTargets.has(el) || !document.body.contains(el) || el.offsetParent === null) {
        seenIconButtons.delete(el);
      }
    }

    return Array.from(seenIconButtons.values())
      .filter((item) => {
        if (item.clicked) return false;
        if (!isButtonEnabled(item.el)) return false;
        if (Array.isArray(allowedTypes) && allowedTypes.length > 0) {
          return allowedTypes.includes(item.type);
        }
        return true;
      })
      .sort((a, b) => a.firstSeenAt - b.firstSeenAt);
  }

  function resetQuestionCycleState() {
    currentQuestionAnswered = false;
    retryAttemptInQuestion = 0;
    noIconWaitTicks = 0;
    lastSolveScanAt = 0;
    state.questionStartTime = Date.now();
    seenIconButtons.clear();
  }

  // --- 4. TRÍCH XUẤT CÂU HỎI + HÌNH ẢNH & GIẢI BẰNG GEMINI (ĐA KEY) ---
  function getQuestionRoot() {
    return (
      document.querySelector('[data-testid="exercise-question-view"]') ||
      document.querySelector(".perseus-renderer") ||
      document.querySelector("main") ||
      document.body
    );
  }

  function getQuestionTextWithDiagramLabels(root) {
    const originalText = (root.innerText || "").trim();
    let questionText = originalText;
    if (/[×*]/.test(originalText) && originalText.includes("=")) {
      const fieldSelector =
        'input:not([type]), input[type="text"]:not(#ka-pinned-url), input[type="number"], input[type="tel"], input[inputmode="numeric"], input[inputmode="decimal"], textarea:not(#ka-accounts-input):not(#ka-quizpeek-keys)';
      const originalFields = Array.from(root.querySelectorAll(fieldSelector));
      const visibleFields = originalFields.filter(
        (field) =>
          field.offsetParent !== null &&
          !field.disabled &&
          !field.closest("#ka-clickmate-panel")
      );
      if (visibleFields.length > 0) {
        const textRoot = root.cloneNode(true);
        const clonedFields = textRoot.querySelectorAll(fieldSelector);
        for (const field of visibleFields) {
          const index = originalFields.indexOf(field);
          clonedFields[index]?.replaceWith(document.createTextNode(" □ "));
        }
        questionText = (textRoot.innerText || textRoot.textContent || "").trim();
      }
    }
    const diagramLabels = Array.from(root.querySelectorAll("svg text"))
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean);
    const uniqueLabels = Array.from(new Set(diagramLabels));
    if (uniqueLabels.length === 0) return questionText.slice(0, 3500);
    return `${questionText}\nNhãn chữ trong sơ đồ: ${uniqueLabels.join(" ")}`.slice(0, 3500);
  }

  function hasExistingAnswerSelected(root) {
    const checkedInputs = root.querySelectorAll('input[type="radio"]:checked, input[type="checkbox"]:checked');
    if (checkedInputs.length > 0) return true;
    const ariaChecked = root.querySelectorAll('[aria-checked="true"]');
    if (ariaChecked.length > 0) return true;
    const filledInputs = Array.from(
      root.querySelectorAll('input[type="text"], input[type="number"], textarea')
    ).filter((el) => el.offsetParent !== null && String(el.value || "").trim().length > 0);
    return filledInputs.length > 0;
  }

  function getQuestionFingerprint() {
    const root = getQuestionRoot();
    const text = (root.innerText || "").trim().slice(0, 600);
    const imgSrcs = Array.from(root.querySelectorAll("img"))
      .map((i) => i.currentSrc || i.src || "")
      .join("|");
    return `${questionTurnIndex}::${window.location.pathname}::${text}::${imgSrcs}`;
  }

  async function svgToBase64(svgEl) {
    try {
      const clone = svgEl.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const sourceNodes = [svgEl, ...svgEl.querySelectorAll("*")];
      const clonedNodes = [clone, ...clone.querySelectorAll("*")];
      const styleProperties = [
        "fill",
        "fill-opacity",
        "stroke",
        "stroke-opacity",
        "stroke-width",
        "stroke-dasharray",
        "stroke-dashoffset",
        "stroke-linecap",
        "stroke-linejoin",
        "opacity",
        "font-family",
        "font-size",
        "font-weight",
        "text-anchor",
        "dominant-baseline",
        "visibility",
        "display"
      ];

      sourceNodes.forEach((source, index) => {
        const computedStyle = window.getComputedStyle(source);
        const declarations = styleProperties
          .map((property) => `${property}:${computedStyle.getPropertyValue(property)}`)
          .filter((declaration) => !declaration.endsWith(":"));
        if (declarations.length > 0) {
          clonedNodes[index].setAttribute("style", declarations.join(";"));
        }
      });

      const rect = svgEl.getBoundingClientRect();
      const width = Math.max(1, Math.ceil(rect.width));
      const height = Math.max(1, Math.ceil(rect.height));
      clone.setAttribute("width", `${width}px`);
      clone.setAttribute("height", `${height}px`);
      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(clone);
      const objectUrl = URL.createObjectURL(
        new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" })
      );
      try {
        const image = new Image();
        image.src = objectUrl;
        await image.decode();

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Không thể tạo ảnh sơ đồ.");
        context.drawImage(image, 0, 0, width, height);
        return {
          mimeType: "image/png",
          base64: canvas.toDataURL("image/png").split(",")[1] || ""
        };
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch (e) {
      return null;
    }
  }

  async function collectQuestionImages(root) {
    const images = [];
    const imgEls = Array.from(root.querySelectorAll("img")).filter(
      (img) => img.offsetParent !== null && (img.currentSrc || img.src)
    );

    const imageResults = await Promise.all(imgEls.slice(0, 5).map(async (img) => {
      const src = img.currentSrc || img.src;
      try {
        if (src.startsWith("data:image/")) {
          const [meta, b64] = src.split(",");
          const mime = (meta.match(/data:(.*?);/) || [])[1] || "image/png";
          return { mimeType: mime, base64: b64 };
        }
        if (img.complete && img.naturalWidth > 0) {
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const dataUrl = canvas.toDataURL("image/png");
          return {
            mimeType: "image/png",
            base64: dataUrl.split(",")[1] || ""
          };
        }
      } catch (e) {}

      const bgRes = await sendMsg({ action: "FETCH_IMAGE_BASE64", url: src });
      if (bgRes && bgRes.success && bgRes.base64) {
        return { mimeType: bgRes.mimeType, base64: bgRes.base64 };
      }
      return null;
    }));
    images.push(...imageResults.filter(Boolean));

    const diagramSvgs = Array.from(root.querySelectorAll("svg")).filter((svg) => {
      const r = svg.getBoundingClientRect();
      return r.width >= 60 && r.height >= 40 && svg.offsetParent !== null;
    }).sort((a, b) => {
      const aRect = a.getBoundingClientRect();
      const bRect = b.getBoundingClientRect();
      return bRect.width * bRect.height - aRect.width * aRect.height;
    });
    const diagramImages = await Promise.all(
      diagramSvgs.slice(0, 3).map((svg) => svgToBase64(svg))
    );
    images.push(...diagramImages.filter(Boolean));

    return images;
  }

  function inspectInteractiveFields(root) {
    const semanticChoiceSelector = [
      '[class*="radio-option"]',
      '[role="radio"]',
      '[role="checkbox"]',
      "[aria-checked]",
      'button[aria-pressed]',
      'input[type="radio"]',
      'input[type="checkbox"]'
    ].join(", ");
    const choiceSelector = [
      '[data-testid*="choice"]',
      '[data-testid*="radio"]',
      semanticChoiceSelector,
      "label"
    ].join(", ");
    const choiceEls = Array.from(root.querySelectorAll(choiceSelector))
      .filter((el) => {
        if (el.offsetParent === null) return false;
        if (
          el.tagName === "LABEL" &&
          !el.querySelector('input[type="radio"], input[type="checkbox"]') &&
          !el.matches('[data-testid*="choice"]')
        ) {
          return false;
        }
        return true;
      })
      .map((el) => {
        if (el.matches('input[type="radio"], input[type="checkbox"]')) {
          return el.closest("label, li") || el;
        }
        if (
          el.matches('[data-testid*="choice"], [data-testid*="radio"]') &&
          el.querySelectorAll(semanticChoiceSelector).length > 1
        ) {
          return null;
        }
        return el;
      })
      .filter(Boolean)
      .filter((el, index, elements) => elements.indexOf(el) === index);

    if (choiceEls.length < 2) {
      const letteredChoices = new Map();
      const candidates = root.querySelectorAll(
        'button, [role="button"], [role="radio"], [role="checkbox"], [tabindex], li, label, div'
      );
      for (const el of candidates) {
        if (el.offsetParent === null || el.disabled) continue;
        const rawText = (el.innerText || el.getAttribute("aria-label") || "").trim();
        const text = rawText.replace(/\s+/g, " ");
        const labelMatch = text.match(/^([A-H])(?:[.)])?(?:\s+(.+))?$/i);
        const markers = text.match(/(?:^|\s)[A-H](?:[.)])?\s+(?=\S)/gi) || [];
        const imageOnlyChoice =
          labelMatch &&
          !labelMatch[2] &&
          Boolean(el.querySelector("img, svg, canvas"));
        if (!labelMatch || (!imageOnlyChoice && markers.length !== 1)) continue;

        const label = labelMatch[1].toUpperCase();
        const priority = el.matches(
          'button, [role="button"], [role="radio"], [role="checkbox"], [tabindex]'
        )
          ? 0
          : el.matches("li, label")
            ? 1
            : 2;
        const current = letteredChoices.get(label);
        if (!current || priority < current.priority) {
          letteredChoices.set(label, { el, priority });
        }
      }

      if (letteredChoices.size >= 2) {
        choiceEls.splice(
          0,
          choiceEls.length,
          ...Array.from(letteredChoices.entries())
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([, item]) => item.el)
        );
      }
    }

    const choices = choiceEls.map((el, index) => {
      const container = el.closest('li, label, [role="radio"], [role="checkbox"]') || el;
      const text = (container.innerText || container.getAttribute("aria-label") || "").trim();
      return { index, text: text.slice(0, 200) };
    });

    const inputEls = Array.from(
      root.querySelectorAll(
        'input:not([type]), input[type="text"]:not(#ka-pinned-url), input[type="number"], input[type="tel"], input[inputmode="numeric"], input[inputmode="decimal"], textarea:not(#ka-accounts-input):not(#ka-quizpeek-keys), .perseus-input input, .perseus-input'
      )
    )
      .filter((el) =>
        el.offsetParent !== null &&
        !el.disabled &&
        !el.matches('input[type="hidden"], input[type="radio"], input[type="checkbox"], input[type="button"], input[type="submit"], input[type="password"]') &&
        !el.closest("#ka-clickmate-panel")
      )
      .map((el) =>
        el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? el : el.querySelector("input, textarea")
      )
      .filter(Boolean)
      .filter((el, index, elements) => elements.indexOf(el) === index);

    const inputs = inputEls.map((inp, index) => ({
      index,
      placeholder: inp.placeholder || "",
      ariaLabel: inp.getAttribute("aria-label") || ""
    }));

    const dropdownEls = Array.from(root.querySelectorAll(
      'select, [role="combobox"], [aria-haspopup="listbox"]'
    ))
      .filter((el) => el.offsetParent !== null && !el.disabled);

    const dropdowns = dropdownEls.map((el, index) => {
      const row = el.closest('tr, [role="row"]');
      let rowLabel = "";
      if (row) {
        const firstCell = row.querySelector('th, td, [role="rowheader"]');
        rowLabel = (firstCell?.innerText || firstCell?.getAttribute("aria-label") || "").trim();
      }
      if (!rowLabel) {
        rowLabel = (el.closest("label")?.innerText || el.getAttribute("aria-label") || "").trim();
      }

      const options = el.tagName === "SELECT"
        ? Array.from(el.options).map((option) => ({ value: option.value, text: option.text.trim() }))
        : [];
      return {
        index,
        rowLabel: rowLabel.slice(0, 200),
        options: options.filter((option) => option.text)
      };
    });

    return { choiceEls, choices, inputEls, inputs, dropdownEls, dropdowns };
  }

  function collectGeometryDragData(root) {
    const svgs = Array.from(root.querySelectorAll("svg")).filter((svg) => {
      const rect = svg.getBoundingClientRect();
      return rect.width >= 60 && rect.height >= 40 && svg.offsetParent !== null;
    }).sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return br.width * br.height - ar.width * ar.height;
    });

    if (svgs.length === 0) return null;

    const svg = svgs[0];
    const rect = svg.getBoundingClientRect();
    const circles = Array.from(svg.querySelectorAll("circle, ellipse")).map((el, index) => {
      const center = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return {
        index,
        x: Math.round(((center.left + center.width / 2 - rect.left) / rect.width) * 1000),
        y: Math.round(((center.top + center.height / 2 - rect.top) / rect.height) * 1000),
        fill: style.fill || el.getAttribute("fill") || "",
        stroke: style.stroke || el.getAttribute("stroke") || "",
        radiusX: Math.round(center.width / 2),
        radiusY: Math.round(center.height / 2)
      };
    }).filter((circle) => circle.radiusX >= 3 && circle.radiusY >= 3);

    const sliders = Array.from(root.querySelectorAll(
      'input[type="range"], [role="slider"], [aria-valuemin], [data-testid*="slider"]'
    )).filter((el) => el.offsetParent !== null).map((el, index) => {
      const r = el.getBoundingClientRect();
      return {
        index,
        x: Math.round(r.left - rect.left),
        y: Math.round(r.top - rect.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        min: el.getAttribute("aria-valuemin") || el.min || "",
        max: el.getAttribute("aria-valuemax") || el.max || "",
        value: el.getAttribute("aria-valuenow") || el.value || "",
        label: (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || "").trim()
      };
    });

    const arrowElements = Array.from(svg.querySelectorAll(
      '[aria-label*="arrow" i], [aria-label*="mũi" i], [data-testid*="arrow" i], marker, path'
    )).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width >= 8 && r.height >= 8;
    }).map((el, index) => {
      const r = el.getBoundingClientRect();
      return {
        index,
        x: Math.round(((r.left + r.width / 2 - rect.left) / rect.width) * 1000),
        y: Math.round(((r.top + r.height / 2 - rect.top) / rect.height) * 1000),
        width: Math.round(r.width),
        height: Math.round(r.height),
        label: (el.getAttribute("aria-label") || el.getAttribute("title") || el.className?.baseVal || "").trim()
      };
    });

    const dashedLines = Array.from(svg.querySelectorAll("path, line, polyline"))
      .map((el, index) => {
        const style = window.getComputedStyle(el);
        const dashArray = style.strokeDasharray || el.getAttribute("stroke-dasharray") || "";
        if (!dashArray || dashArray === "none" || typeof el.getTotalLength !== "function") {
          return null;
        }
        try {
          const length = el.getTotalLength();
          const matrix = el.getScreenCTM();
          if (length < 40 || !matrix) return null;
          const start = el.getPointAtLength(0);
          const end = el.getPointAtLength(length);
          const toViewportPoint = (point) => {
            const svgPoint = svg.createSVGPoint();
            svgPoint.x = point.x;
            svgPoint.y = point.y;
            const screenPoint = svgPoint.matrixTransform(matrix);
            return {
              x: Math.round(((screenPoint.x - rect.left) / rect.width) * 1000),
              y: Math.round(((screenPoint.y - rect.top) / rect.height) * 1000)
            };
          };
          return {
            index,
            from: toViewportPoint(start),
            to: toViewportPoint(end),
            length,
            stroke: style.stroke || el.getAttribute("stroke") || ""
          };
        } catch (error) {
          return null;
        }
      })
      .filter(Boolean);

    const textLabels = Array.from(svg.querySelectorAll("text, tspan"))
      .map((el) => {
        const label = (el.textContent || "").replace(/\s+/g, " ").trim();
        const r = el.getBoundingClientRect();
        return {
          text: label,
          x: Math.round(((r.left + r.width / 2 - rect.left) / rect.width) * 1000),
          y: Math.round(((r.top + r.height / 2 - rect.top) / rect.height) * 1000)
        };
      })
      .filter((item) => item.text && item.text.length <= 30);

    return {
      viewport: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      circles,
      sliders,
      arrowElements,
      dashedLines,
      textLabels
    };
  }

  function isBlueColor(value) {
    const color = String(value || "");
    const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgb) {
      const [, red, green, blue] = rgb.map(Number);
      return blue > 80 && blue >= red * 1.1 && blue >= green * 1.05;
    }
    const hex = color.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const red = parseInt(hex[1].slice(0, 2), 16);
      const green = parseInt(hex[1].slice(2, 4), 16);
      const blue = parseInt(hex[1].slice(4, 6), 16);
      return blue > 80 && blue >= red * 1.1 && blue >= green * 1.05;
    }
    return /blue|indigo/i.test(color);
  }

  function isBlackColor(value) {
    const color = String(value || "");
    const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgb) {
      const [, red, green, blue] = rgb.map(Number);
      return Math.max(red, green, blue) <= 70;
    }
    const hex = color.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const red = parseInt(hex[1].slice(0, 2), 16);
      const green = parseInt(hex[1].slice(2, 4), 16);
      const blue = parseInt(hex[1].slice(4, 6), 16);
      return Math.max(red, green, blue) <= 70;
    }
    return /^(black|#000)$/i.test(color.trim());
  }

  function derivePerpendicularDragMoves(questionText, geometry) {
    if (!/vuong goc|perpendicular/.test(normalizeDropdownText(questionText))) return null;
    if (!geometry?.viewport || !geometry.dashedLines?.length) return null;

    const uniquePoints = (points) => points.filter((point, index, list) =>
      list.findIndex((other) =>
        Math.hypot(point.x - other.x, point.y - other.y) < 12
      ) === index
    );
    const bluePoints = uniquePoints((geometry.circles || []).filter((circle) =>
      [circle.fill, circle.stroke].some(isBlueColor)
    ));
    const blackPoints = uniquePoints((geometry.circles || []).filter((circle) =>
      [circle.fill, circle.stroke].some(isBlackColor) &&
      ![circle.fill, circle.stroke].some(isBlueColor)
    ));
    if (bluePoints.length !== 2 || blackPoints.length < 2) return null;

    const line = [...geometry.dashedLines].sort((left, right) => right.length - left.length)[0];
    const lineVector = { x: line.to.x - line.from.x, y: line.to.y - line.from.y };
    const lineLength = Math.hypot(lineVector.x, lineVector.y);
    if (lineLength < 20) return null;

    const pairs = [];
    for (let first = 0; first < blackPoints.length; first += 1) {
      for (let second = first + 1; second < blackPoints.length; second += 1) {
        const from = blackPoints[first];
        const to = blackPoints[second];
        const vector = { x: to.x - from.x, y: to.y - from.y };
        const length = Math.hypot(vector.x, vector.y);
        if (length < 20) continue;
        const cosine = Math.abs(
          (vector.x * lineVector.x + vector.y * lineVector.y) / (length * lineLength)
        );
        if (cosine <= 0.08) pairs.push({ from, to, cosine, length });
      }
    }
    pairs.sort((left, right) => left.cosine - right.cosine || right.length - left.length);
    const pair = pairs[0];
    if (!pair) return null;

    const directDistance =
      Math.hypot(bluePoints[0].x - pair.from.x, bluePoints[0].y - pair.from.y) +
      Math.hypot(bluePoints[1].x - pair.to.x, bluePoints[1].y - pair.to.y);
    const reverseDistance =
      Math.hypot(bluePoints[0].x - pair.to.x, bluePoints[0].y - pair.to.y) +
      Math.hypot(bluePoints[1].x - pair.from.x, bluePoints[1].y - pair.from.y);
    const targets = directDistance <= reverseDistance
      ? [pair.from, pair.to]
      : [pair.to, pair.from];
    const toScreen = (point) => ({
      x: geometry.viewport.left + (point.x / 1000) * geometry.viewport.width,
      y: geometry.viewport.top + (point.y / 1000) * geometry.viewport.height
    });

    return {
      moves: bluePoints.map((point, index) => ({
        coordinate_space: "viewport",
        from: toScreen(point),
        to: toScreen(targets[index])
      }))
    };
  }

  function deriveTrapezoidAreaAnswer(questionText, inputCount, choiceCount, geometry, root) {
    if (
      !/dien tich|area/.test(normalizeDropdownText(questionText)) ||
      inputCount !== 1 ||
      choiceCount > 0
    ) {
      return null;
    }

    const dimensionLabelPattern =
      /^(-?\d+(?:[.,]\d+)?)(?:\s*(mm|cm|m|km|in|ft))?$/i;
    const labelElements = root
      ? [
          ...root.querySelectorAll("svg text"),
          ...Array.from(root.querySelectorAll("*")).filter(
              (element) => {
                const svg = element.closest("svg");
                if (svg && !element.closest("foreignObject")) return false;
                const text = String(element.innerText || element.textContent || "")
                  .replace(/\s+/g, " ")
                  .trim();
                if (!dimensionLabelPattern.test(text)) return false;
                return !Array.from(element.children).some((child) =>
                  dimensionLabelPattern.test(
                    String(child.innerText || child.textContent || "")
                      .replace(/\s+/g, " ")
                      .trim()
                  )
                );
              }
          )
        ]
      : [];
    const visibleDimensions = labelElements
      .map((element) => {
          const text = String(element.innerText || element.textContent || "")
            .replace(/\s+/g, " ")
            .trim();
        if (!dimensionLabelPattern.test(text)) return null;
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
          text,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2
        };
      })
      .filter(Boolean);
    const viewport = geometry?.viewport;
    const diagramDimensions = viewport
      ? visibleDimensions.filter((item) =>
          item.x >= viewport.left - viewport.width * 0.5 &&
          item.x <= viewport.left + viewport.width * 1.5 &&
          item.y >= viewport.top - viewport.height * 0.5 &&
          item.y <= viewport.top + viewport.height * 1.5
        )
      : visibleDimensions;
    const useVisibleDimensions =
      diagramDimensions.length >= 3 || visibleDimensions.length >= 3;
    const labels = diagramDimensions.length >= 3
      ? diagramDimensions
      : useVisibleDimensions
        ? visibleDimensions
        : geometry?.textLabels || [];
    if (labels.length < 3) return null;

    const dimensions = [];
    for (const label of labels) {
      const match = String(label.text || "").trim().match(dimensionLabelPattern);
      if (!match) continue;
      const value = Number(match[1].replace(",", "."));
      if (!Number.isFinite(value) || value <= 0) continue;
      const duplicate = dimensions.some((item) =>
        item.value === value &&
        Math.abs(item.x - label.x) <= (useVisibleDimensions ? 8 : 40) &&
        Math.abs(item.y - label.y) <= (useVisibleDimensions ? 8 : 40)
      );
      if (!duplicate) {
        dimensions.push({
          value,
          unit: (match[2] || "").toLowerCase(),
          x: label.x,
          y: label.y
        });
      }
    }
    if (dimensions.length !== 3) return null;
    const units = new Set(dimensions.map((item) => item.unit).filter(Boolean));
    if (units.size > 1) return null;

    dimensions.sort((left, right) => left.y - right.y);
    const [upperBase, height, lowerBase] = dimensions;
    const verticalSpan = lowerBase.y - upperBase.y;
    const heightPosition = verticalSpan > 0
      ? (height.y - upperBase.y) / verticalSpan
      : 0;
    const minimumSpan = useVisibleDimensions ? 8 : 40;
    if (
      verticalSpan < minimumSpan ||
      heightPosition < 0.15 ||
      heightPosition > 0.85
    ) {
      return null;
    }

    const area = ((upperBase.value + lowerBase.value) * height.value) / 2;
    if (!Number.isFinite(area) || area <= 0) return null;
    return {
      area: Math.round(area * 1000000) / 1000000,
      upperBase: upperBase.value,
      lowerBase: lowerBase.value,
      height: height.value
    };
  }

  function isRedColor(value) {
    const color = String(value || "");
    const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgb) {
      const [, red, green, blue] = rgb.map(Number);
      return red > 120 && red >= green * 1.35 && red >= blue * 1.35;
    }
    const hex = color.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      const red = parseInt(hex[1].slice(0, 2), 16);
      const green = parseInt(hex[1].slice(2, 4), 16);
      const blue = parseInt(hex[1].slice(4, 6), 16);
      return red > 120 && red >= green * 1.35 && red >= blue * 1.35;
    }
    return /red|crimson/i.test(color);
  }

  function findNumberLineLabelRow(candidates) {
    let bestRow = [];
    for (const anchor of candidates) {
      const row = candidates
        .filter((item) => Math.abs(item.y - anchor.y) <= 10)
        .sort((left, right) => left.x - right.x)
        .filter((item, index, items) =>
          index === 0 ||
          item.value !== items[index - 1].value ||
          Math.abs(item.x - items[index - 1].x) > 6
        );
      let sequence = [];
      let sequenceStep = null;
      for (const item of row) {
        const previous = sequence[sequence.length - 1];
        const step = previous ? item.value - previous.value : 0;
        if (
          previous &&
          step > 0 &&
          (sequenceStep === null || step === sequenceStep) &&
          item.x > previous.x + 2
        ) {
          sequenceStep = step;
          sequence.push(item);
        } else {
          if (sequence.length > bestRow.length) bestRow = sequence;
          sequence = [item];
          sequenceStep = null;
        }
      }
      if (sequence.length > bestRow.length) bestRow = sequence;
    }
    return bestRow.length >= 5 ? bestRow : [];
  }

  function collectNumberLineLabelRow(root, geometry) {
    const candidates = [];
    const seenLabels = new Set();
    for (const el of root.querySelectorAll("*")) {
      const isSvgText = el.tagName.toLowerCase() === "text" || el.tagName.toLowerCase() === "tspan";
      if (!isSvgText && el.children.length > 0) continue;
      const text = (isSvgText ? el.textContent : el.innerText || el.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!/^\d{1,4}$/.test(text) || el.getClientRects().length === 0) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const candidate = {
        value: Number(text),
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2
      };
      const key = `${candidate.value}:${Math.round(candidate.x / 4)}:${Math.round(candidate.y / 4)}`;
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      candidates.push(candidate);
    }

    let labels = findNumberLineLabelRow(candidates);
    if (labels.length === 0 && geometry?.viewport) {
      labels = findNumberLineLabelRow((geometry.textLabels || [])
        .filter((item) => /^\d{1,4}$/.test(item.text.trim()))
        .map((item) => ({
          value: Number(item.text.trim()),
          x: geometry.viewport.left + (item.x / 1000) * geometry.viewport.width,
          y: geometry.viewport.top + (item.y / 1000) * geometry.viewport.height
        })));
    }
    return labels;
  }

  function findNumberLineMarker(root, labels, colorMatcher) {
    if (labels.length < 2) return null;
    const rowY = labels.reduce((sum, item) => sum + item.y, 0) / labels.length;
    const minX = labels[0].x - 24;
    const maxX = labels[labels.length - 1].x + 24;
    const markers = [];
    for (const el of root.querySelectorAll("circle, ellipse, path, rect, *")) {
      const rect = el.getBoundingClientRect();
      if (
        rect.width < 5 || rect.height < 5 ||
        rect.width > 40 || rect.height > 40 ||
        Math.abs(rect.width - rect.height) > 12 ||
        rect.left + rect.width / 2 < minX ||
        rect.left + rect.width / 2 > maxX
      ) continue;

      const style = window.getComputedStyle(el);
      const tagName = el.tagName.toLowerCase();
      const isSvgPoint = tagName === "circle" || tagName === "ellipse";
      const isCompactSvgPoint = el.namespaceURI === "http://www.w3.org/2000/svg" &&
        (tagName === "path" || tagName === "rect") &&
        Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 1.3;
      const isRoundHtmlPoint = !isSvgPoint &&
        /50%/.test(style.borderRadius || "") &&
        rect.width >= 7 && rect.height >= 7;
      if (!isSvgPoint && !isCompactSvgPoint && !isRoundHtmlPoint) continue;
      if (
        ![
          style.fill,
          style.stroke,
          style.backgroundColor,
          style.borderColor,
          el.getAttribute("fill"),
          el.getAttribute("stroke")
        ].some(colorMatcher)
      ) continue;

      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      if (y < rowY - 80 || y > rowY - 5) continue;
      markers.push({ x, y, score: Math.abs((rowY - y) - 20) });
    }
    return markers.sort((left, right) => left.score - right.score)[0] || null;
  }

  function findNumberLinePointLabel(root, labels, geometry, label, colorMatcher) {
    const rowY = labels.reduce((sum, item) => sum + item.y, 0) / labels.length;
    const minX = labels[0].x - 24;
    const maxX = labels[labels.length - 1].x + 24;
    const candidates = [];
    for (const el of root.querySelectorAll("*")) {
      const isSvgText = el.tagName.toLowerCase() === "text" || el.tagName.toLowerCase() === "tspan";
      if (!isSvgText && el.children.length > 0) continue;
      const text = (isSvgText ? el.textContent : el.innerText || el.textContent || "").trim();
      if (normalizeDropdownText(text) !== normalizeDropdownText(label) || el.getClientRects().length === 0) continue;

      const style = window.getComputedStyle(el);
      if (![style.color, style.fill, style.stroke].some(colorMatcher)) continue;
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      if (x < minX || x > maxX || y < rowY - 80 || y > rowY - 5) continue;
      candidates.push({ x, y, score: Math.abs((rowY - y) - 28) });
    }

    const pointLabel = candidates.sort((left, right) => left.score - right.score)[0];
    if (pointLabel) return pointLabel;

    if (geometry?.viewport) {
      const svgLabel = (geometry.textLabels || []).find((item) =>
        normalizeDropdownText(item.text) === normalizeDropdownText(label)
      );
      if (svgLabel) {
        return {
          x: geometry.viewport.left + (svgLabel.x / 1000) * geometry.viewport.width,
          y: geometry.viewport.top + (svgLabel.y / 1000) * geometry.viewport.height
        };
      }
    }
    return null;
  }

  function collectNumberLineDragData(root, geometry, targetValue) {
    const labels = collectNumberLineLabelRow(root, geometry);
    if (labels.length < 5) return { isNumberLine: false, moves: [] };

    const targetLabel = labels.find((item) => item.value === targetValue);
    if (!targetLabel) return { isNumberLine: true, moves: [] };
    let marker = findNumberLineMarker(root, labels, isBlueColor);
    if (!marker && geometry?.viewport) {
      const bluePoint = geometry.circles.find((circle) =>
        isBlueColor(circle.fill) || isBlueColor(circle.stroke)
      ) || (geometry.circles.length === 1 ? geometry.circles[0] : null);
      if (bluePoint) {
        marker = {
          x: geometry.viewport.left + (bluePoint.x / 1000) * geometry.viewport.width,
          y: geometry.viewport.top + (bluePoint.y / 1000) * geometry.viewport.height
        };
      }
    }
    if (!marker) return { isNumberLine: true, moves: [] };

    return {
      isNumberLine: true,
      moves: [{
        coordinate_space: "viewport",
        from: { x: marker.x, y: marker.y },
        to: { x: targetLabel.x, y: marker.y }
      }]
    };
  }

  function collectDragDropData(root) {
    const viewportRect = root.getBoundingClientRect();
    if (viewportRect.width <= 0 || viewportRect.height <= 0) return null;

    const elements = Array.from(root.querySelectorAll("*")).filter((el) => {
      if (el.closest("#ka-clickmate-panel") || el.getClientRects().length === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width >= 4 && rect.height >= 10 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    });
    const rectOf = (el) => el.getBoundingClientRect();
    const labelOf = (el) =>
      (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || el.textContent || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
    const positionOf = (el) => {
      const rect = rectOf(el);
      return {
        x: Math.round(((rect.left + rect.width / 2 - viewportRect.left) / viewportRect.width) * 1000),
        y: Math.round(((rect.top + rect.height / 2 - viewportRect.top) / viewportRect.height) * 1000),
        width: Math.round((rect.width / viewportRect.width) * 1000),
        height: Math.round((rect.height / viewportRect.height) * 1000)
      };
    };
    const styleCache = new Map();
    const styleOf = (el) => {
      if (!styleCache.has(el)) styleCache.set(el, window.getComputedStyle(el));
      return styleCache.get(el);
    };
    const isDashed = (style) =>
      [style.borderTopStyle, style.borderRightStyle, style.borderBottomStyle, style.borderLeftStyle]
        .some((value) => value === "dashed" || value === "dotted");
    const dashedAncestors = new Set();
    for (const el of elements) {
      if (!isDashed(styleOf(el))) continue;
      for (let parent = el.parentElement; parent && root.contains(parent); parent = parent.parentElement) {
        dashedAncestors.add(parent);
      }
    }

    const cardCandidates = elements.map((el) => {
      const rect = rectOf(el);
      const style = styleOf(el);
      const text = labelOf(el);
      const testId = el.getAttribute("data-testid") || "";
      const className = typeof el.className === "string" ? el.className : "";
      const explicit = el.draggable ||
        el.hasAttribute("aria-grabbed") ||
        el.hasAttribute("aria-roledescription") && /drag/i.test(el.getAttribute("aria-roledescription")) ||
        /drag|draggable/i.test(`${testId} ${className}`);
      const hasCardStyle =
        (style.borderStyle !== "none" && style.borderWidth !== "0px") ||
        (style.boxShadow && style.boxShadow !== "none") ||
        /^(grab|grabbing)$/.test(style.cursor);

      if (!text || text.length > 40 || rect.width > 240 || rect.height > 180) return null;
      return {
        el,
        text,
        explicit,
        hasCardStyle,
        compactInteractive: text.length <= 1 && !el.closest("svg") &&
          el.matches("button, [role='button'], [role='option'], [tabindex]"),
        rect,
        style,
        testId,
        className
      };
    }).filter(Boolean);

    let cardItems = cardCandidates.filter((candidate) => {
      const siblings = cardCandidates.filter((sibling) => {
        if (sibling.el.parentElement !== candidate.el.parentElement) return false;
        const widthRatio = sibling.rect.width / candidate.rect.width;
        const heightRatio = sibling.rect.height / candidate.rect.height;
        return widthRatio >= 0.75 && widthRatio <= 1.33 &&
          heightRatio >= 0.75 && heightRatio <= 1.33;
      });
      return candidate.explicit || candidate.hasCardStyle ||
        candidate.compactInteractive ||
        (/^\d$/.test(candidate.text) && !candidate.el.closest("svg") && siblings.length >= 2);
    }).filter((candidate, index, candidates) => {
      return !candidates.some((other, otherIndex) =>
        otherIndex !== index &&
        other.el !== candidate.el &&
        other.el.contains(candidate.el) &&
        other.text === candidate.text &&
        other.rect.width >= candidate.rect.width &&
        other.rect.height >= candidate.rect.height
      );
    }).slice(0, 20);

    const digitCandidates = elements.filter((el) =>
      !el.closest("svg") && /^\d$/.test(labelOf(el))
    ).map((el) => ({
      el,
      text: labelOf(el),
      rect: rectOf(el)
    })).sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)
      .filter((candidate, index, candidates) =>
        !candidates.slice(0, index).some((other) =>
          other.text === candidate.text &&
          other.el.contains(candidate.el) &&
          other.rect.width >= candidate.rect.width &&
          other.rect.height >= candidate.rect.height
        )
      );
    let bestDigitRow = [];
    for (const anchor of digitCandidates) {
      const row = digitCandidates.filter((candidate) =>
        Math.abs(
          candidate.rect.top + candidate.rect.height / 2 -
          anchor.rect.top - anchor.rect.height / 2
        ) <= Math.max(12, Math.min(candidate.rect.height, anchor.rect.height) * 0.6)
      );
      if (row.length > bestDigitRow.length) bestDigitRow = row;
    }
    if (bestDigitRow.length > cardItems.length) {
      cardItems = bestDigitRow.sort((a, b) => a.rect.left - b.rect.left).map((candidate) => ({
        ...candidate,
        explicit: false,
        hasCardStyle: false,
        style: styleOf(candidate.el),
        testId: candidate.el.getAttribute("data-testid") || "",
        className: typeof candidate.el.className === "string" ? candidate.el.className : ""
      }));
    }

    const cardItemElements = new Set(cardItems.map((item) => item.el));
    const cardSourceContainers = new Set();
    for (const item of cardItems) {
      for (let parent = item.el.parentElement; parent && parent !== root; parent = parent.parentElement) {
        const containedItems = cardItems.filter((other) =>
          other.el === parent || parent.contains(other.el)
        ).length;
        if (containedItems > 1) break;
        cardSourceContainers.add(parent);
      }
    }

    const dropCandidates = elements.map((el) => {
      if (cardItemElements.has(el) || cardSourceContainers.has(el)) return null;
      const rect = rectOf(el);
      const style = styleOf(el);
      const label = labelOf(el);
      const className = typeof el.className === "string" ? el.className : "";
      const testId = el.getAttribute("data-testid") || "";
      const explicit = el.hasAttribute("aria-dropeffect") ||
        /drop|target|slot|answer/i.test(`${testId} ${className}`);
      const dashed = isDashed(style);
      const hasDashedChild = dashedAncestors.has(el);
      const hasBorder = [style.borderTopStyle, style.borderRightStyle, style.borderBottomStyle, style.borderLeftStyle]
        .some((value) => value !== "none");
      const emptyOutlined = !label && hasBorder && rect.width >= 48 && rect.height >= 24;
      if (!(explicit || dashed || hasDashedChild || emptyOutlined)) return null;
      if (rect.width > viewportRect.width || rect.height > 360) return null;
      return {
        el,
        label,
        rect,
        explicit,
        dashed,
        hasDashedChild,
        className,
        testId,
        score: (explicit ? 100 : 0) + (dashed ? 70 : 0) +
          (hasDashedChild ? 50 : 0) + (emptyOutlined ? 20 : 0)
      };
    }).filter(Boolean).sort((a, b) =>
      b.score - a.score || a.rect.width * a.rect.height - b.rect.width * b.rect.height
    ).filter((candidate, index, candidates) => {
      return !candidates.slice(0, index).some((other) =>
        other.el.contains(candidate.el) &&
        other.label === candidate.label &&
        Math.abs(other.rect.width - candidate.rect.width) < 3 &&
        Math.abs(other.rect.height - candidate.rect.height) < 3
      );
    }).slice(0, 20);

    return {
      viewport: {
        left: Math.round(viewportRect.left),
        top: Math.round(viewportRect.top),
        width: Math.round(viewportRect.width),
        height: Math.round(viewportRect.height)
      },
      items: cardItems.map((item, index) => ({
        index,
        text: item.text,
        tag: item.el.tagName.toLowerCase(),
        role: item.el.getAttribute("role") || "",
        draggable: Boolean(item.el.draggable),
        cursor: item.style.cursor,
        className: item.className.slice(0, 100),
        ...positionOf(item.el)
      })),
      itemElements: cardItems.map((item) => item.el),
      zones: dropCandidates.map((zone, index) => ({
        index,
        text: zone.label,
        tag: zone.el.tagName.toLowerCase(),
        role: zone.el.getAttribute("role") || "",
        dashed: zone.dashed,
        containsDashedSlot: zone.hasDashedChild,
        className: zone.className.slice(0, 100),
        ...positionOf(zone.el)
      })),
      zoneElements: dropCandidates.map((zone) => zone.el)
    };
  }

  function getNumberComparisonTarget(questionText) {
    const text = normalizeDropdownText(questionText);
    const lessMatch = text.match(/(?:<\s*|be hon|nho hon|less than)\s*(-?\d+(?:[.,]\d+)?)/);
    const greaterMatch = text.match(/(?:>\s*|lon hon|greater than|more than)\s*(-?\d+(?:[.,]\d+)?)/);
    if (!lessMatch || !greaterMatch) return null;

    const lessTarget = Number(lessMatch[1].replace(",", "."));
    const greaterTarget = Number(greaterMatch[1].replace(",", "."));
    if (!Number.isFinite(lessTarget) || lessTarget !== greaterTarget) return null;

    return {
      value: lessTarget,
      lessFirst: lessMatch.index < greaterMatch.index
    };
  }

  function deriveNumberComparisonMatrix(questionText, root, choiceEls) {
    const target = getNumberComparisonTarget(questionText);
    if (!target) return null;

    const searchRoot = root.ownerDocument || document;
    const radioSelector =
      'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [aria-checked], button[aria-pressed], [class*="radio" i], [class*="checkbox" i], [data-testid*="radio" i]';
    const semanticSelector =
      'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]';
    const radioElements = Array.from(new Set([
      ...choiceEls,
      ...searchRoot.querySelectorAll(`${radioSelector}, label`)
    ]));
    let controls = radioElements
      .filter((el) =>
        el.matches(radioSelector) ||
        Boolean(el.querySelector(semanticSelector))
      )
      .map((el) => {
        const semanticControl = el.matches(semanticSelector)
          ? el
          : el.querySelector(semanticSelector) || el;
        if (
          semanticControl !== el &&
          el.querySelectorAll(semanticSelector).length > 1
        ) {
          return null;
        }
        const visualControl = semanticControl.matches('input[type="radio"], input[type="checkbox"]')
          ? semanticControl.closest("label") || (semanticControl === el ? el.parentElement : el)
          : semanticControl;
        const rect = visualControl?.getBoundingClientRect() || semanticControl.getBoundingClientRect();
        return {
          el: semanticControl,
          rect,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          priority: semanticControl === el ? 0 : 1
        };
      })
      .filter((item) =>
        item &&
        item.rect.width > 0 &&
        item.rect.height > 0
      );
    let visualFallbackCount = 0;
    if (controls.length < 4) {
      const visualCandidates = Array.from(searchRoot.querySelectorAll("svg circle, *"));
      for (const el of visualCandidates) {
        const isSvgCircle = el.tagName?.toLowerCase() === "circle";
        if (el.offsetParent === null && !isSvgCircle) continue;
        const rect = el.getBoundingClientRect();
        const size = Math.min(rect.width, rect.height);
        if (
          size < 12 ||
          size > 56 ||
          Math.abs(rect.width - rect.height) > 5
        ) {
          continue;
        }

        const style = window.getComputedStyle(el);
        const radius = Number.parseFloat(style.borderTopLeftRadius || style.borderRadius);
        const isRound =
          isSvgCircle ||
          (String(style.borderTopLeftRadius || style.borderRadius).includes("%") &&
            radius >= 40) ||
          (Number.isFinite(radius) && radius >= size * 0.4);
        const hasOutline =
          Number.parseFloat(style.borderTopWidth) > 0 &&
          style.borderTopStyle !== "none" &&
          style.borderTopColor !== "transparent";
        const hasSvgStroke = isSvgCircle && style.stroke && style.stroke !== "none";
        if (!isRound || (!hasOutline && !hasSvgStroke)) continue;

        let clickTarget = el;
        let ancestor = el.parentElement;
        for (let depth = 0; ancestor && ancestor !== searchRoot && depth < 4; depth += 1) {
          const ancestorStyle = window.getComputedStyle(ancestor);
          if (
            ancestor.matches("button, label, [role], [tabindex], [aria-checked], [aria-pressed]") ||
            ancestorStyle.cursor === "pointer"
          ) {
            clickTarget = ancestor;
            break;
          }
          ancestor = ancestor.parentElement;
        }

        controls.push({
          el: clickTarget,
          rect,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          priority: 2,
          visualOnly: true
        });
        visualFallbackCount += 1;
      }
    }

    const rows = [];
    for (const control of controls) {
      let row = rows.find((candidate) => Math.abs(candidate.y - control.y) <= 10);
      if (!row) {
        row = { y: control.y, controls: [] };
        rows.push(row);
      }

      const duplicate = row.controls.find((item) => Math.abs(item.x - control.x) <= 10);
      if (!duplicate) {
        row.controls.push(control);
      } else if (control.priority < duplicate.priority) {
        row.controls[row.controls.indexOf(duplicate)] = control;
      }
    }

    const matrixRows = rows
      .map((row) => ({
        y: row.y,
        controls: row.controls.sort((left, right) => left.x - right.x)
      }))
      .filter((row) => row.controls.length === 2)
      .sort((left, right) => left.y - right.y);
    if (matrixRows.length < 2) {
      return {
        error:
          `Không dựng được bảng: ${radioElements.length} ứng viên, ${controls.length} ô chọn có tọa độ, ` +
          `${rows.length} hàng (${rows.map((row) => row.controls.length).join(", ") || "không có"} ô/hàng); ` +
          `${visualFallbackCount} ô được nhận diện bằng hình dạng.`
      };
    }

    const firstRowY = matrixRows[0].y;
    const optionCenters = matrixRows[0].controls.map((control) => control.x);
    const headerPositions = { less: [], greater: [] };
    const textElements = Array.from(searchRoot.querySelectorAll(
      "span, div, p, td, th, li, text, [role='cell'], [role='columnheader']"
    ));

    for (const el of textElements) {
      if (el.offsetParent === null) continue;
      const text = (el.innerText || el.textContent || "").trim();
      const match = text.match(/^(<=|>=|≤|≥|<|>)\s*(-?\d+(?:[.,]\d+)?)$/);
      if (!match || Number(match[2].replace(",", ".")) !== target.value) continue;
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      if (y >= firstRowY) continue;
      headerPositions[match[1] === "<" || match[1] === "<=" || match[1] === "≤" ? "less" : "greater"].push(x);
    }

    let lessColumnIndex = target.lessFirst ? 0 : 1;
    const lessHeader = headerPositions.less[0];
    const greaterHeader = headerPositions.greater[0];
    if (Number.isFinite(lessHeader) && Number.isFinite(greaterHeader)) {
      const closestColumn = (x) =>
        optionCenters.reduce(
          (bestIndex, center, index) =>
            Math.abs(center - x) < Math.abs(optionCenters[bestIndex] - x) ? index : bestIndex,
          0
        );
      const detectedLessIndex = closestColumn(lessHeader);
      const detectedGreaterIndex = closestColumn(greaterHeader);
      if (detectedLessIndex !== detectedGreaterIndex) lessColumnIndex = detectedLessIndex;
    }

    const numberElements = Array.from(searchRoot.querySelectorAll(
      "span, div, p, td, th, li, text, [role='cell'], [role='rowheader']"
    ));
    const numberPattern = /^[+\-−]?\d+(?:[.,]\d+)?$/;
    const answers = [];

    for (const row of matrixRows) {
      const leftOptionX = row.controls[0].x;
      const labels = numberElements
        .filter((el) => el.offsetParent !== null)
        .map((el) => {
          const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, "");
          if (!numberPattern.test(text)) return null;
          const value = Number(text.replace("−", "-").replace(",", "."));
          if (!Number.isFinite(value)) return null;
          const rect = el.getBoundingClientRect();
          const centerY = rect.top + rect.height / 2;
          if (rect.right > leftOptionX + 2 || Math.abs(centerY - row.y) > 24) return null;
          return {
            value,
            verticalDistance: Math.abs(centerY - row.y),
            right: rect.right
          };
        })
        .filter(Boolean)
        .sort((left, right) =>
          left.verticalDistance - right.verticalDistance || right.right - left.right
        );
      if (labels.length === 0) {
        return {
          error:
            `Đọc được ${matrixRows.length} hàng và ${controls.length} ô chọn, ` +
            `nhưng không tìm thấy nhãn số gần hàng ${answers.length + 1}.`
        };
      }

      const rowValue = labels[0].value;
      if (rowValue === target.value) {
        return {
          error: `Số ${rowValue} bằng ${target.value}; đề không cung cấp cột cho trường hợp bằng nhau.`
        };
      }

      const relation = rowValue < target.value ? "less" : "greater";
      const columnIndex = relation === "less" ? lessColumnIndex : 1 - lessColumnIndex;
      answers.push({
        value: rowValue,
        relation,
        control: row.controls[columnIndex].el,
        visualOnly: Boolean(row.controls[columnIndex].visualOnly),
        visualSignature: getChoiceVisualSignature(row.controls[columnIndex].el)
      });
    }

    return { target: target.value, answers };
  }

  function getQuizPromptProfile(questionText, inputCount, choiceCount) {
    const text = normalizeDropdownText(questionText);
    const comparisonTarget = getNumberComparisonTarget(questionText);
    if (
      comparisonTarget &&
      /moi so|each number|each of these/.test(text)
    ) {
      return {
        name: "so sánh từng số với một mốc",
        guidance: `Đọc từng số trong bảng và so sánh độc lập với ${comparisonTarget.value}. Chọn đúng một radio trong chính hàng đó: cột bé hơn/nhỏ hơn nếu số < ${comparisonTarget.value}, cột lớn hơn nếu số > ${comparisonTarget.value}. Không gộp các hàng thành một câu trắc nghiệm và không bỏ sót hàng nào.`
      };
    }
    if (/dien tich|area/.test(text)) {
      return {
        name: "tính diện tích",
        guidance: "Xác định hình và công thức phù hợp: hình chữ nhật = dài × rộng; hình bình hành = đáy × chiều cao vuông góc; tam giác = đáy × chiều cao ÷ 2. Chỉ dùng công thức hình thang khi dấu mũi tên xác nhận hai đáy song song: diện tích = (đáy 1 + đáy 2) × chiều cao ÷ 2. Không tính hình thang như hình chữ nhật bằng cách lấy một đáy × chiều cao; phải dùng cả hai đáy song song. Nếu đoạn nét đứt thẳng đứng nối hai đáy và có dấu góc vuông, nhãn cạnh đoạn đó là chiều cao h, không phải cạnh xiên. Gán số đo theo đúng đoạn được ghi nhãn, không suy ra chỉ từ vị trí gần nhau. Thay số, tính tổng hai đáy trước rồi nhân chiều cao và chia 2; giữ phần thập phân, không làm tròn nếu đề không yêu cầu (ví dụ 13 ÷ 2 = 6.5, không phải 7). Trường calculation phải ghi biểu thức số và kết quả đầy đủ (ví dụ (3 + 2) × 3 ÷ 2 = 7.5); input_values phải bằng kết quả chính xác của biểu thức, không làm tròn. Trả giá trị số không kèm đơn vị."
      };
    }
    if (/(vuong goc|perpendicular)/.test(text) && /(duong thang|line)/.test(text)) {
      return {
        name: "dựng đường vuông góc",
        guidance: "Dùng hình để xác định đường đứt khúc làm chuẩn, các điểm đen và hai đầu/điểm điều khiển của đường xanh. Chọn cặp điểm đen sao cho đoạn nối vuông góc với đường chuẩn; kiểm tra hướng bằng tích vô hướng bằng 0. Nếu cần thao tác kéo, trả type geometry_drag và drag_moves với tọa độ chuẩn hóa 0–1000; không trả lời bằng mô tả chữ."
      };
    }
    if (
      /hinh gi|what shape|quadrilateral|tu giac|hinh thoi|hinh chu nhat|hinh vuong/.test(text) ||
      (/4 canh|four sides/.test(text) && /4 goc vuong|four right angles/.test(text))
    ) {
      return {
        name: "phân loại tứ giác",
        guidance: "Dựa vào số cạnh, nhãn độ dài và dấu góc vuông; không kết luận chỉ từ hình vẽ có vẻ nghiêng hay vuông. Hình chữ nhật có bốn góc vuông; hình thoi có bốn cạnh bằng nhau; hình vuông có cả hai tính chất. Nếu đề nêu đặc điểm '4 cạnh và 4 góc vuông', kiểm tra đủ bốn dấu góc vuông ở từng lựa chọn; các cạnh bằng nhau không thay thế dấu góc vuông. Nếu hình có cả bốn cạnh cùng độ dài nhưng không có dấu góc vuông thì chọn hình thoi và hình tứ giác, không tự suy ra hình vuông/chữ nhật. Với yêu cầu chọn tất cả, chọn mọi tên gọi đúng, kể cả loại tổng quát."
      };
    }
    if (/khoi.*bieu dien.*phep tinh|blocks?.*represent.*operation|base.?ten/.test(text)) {
      return {
        name: "khối hàng chục và đơn vị",
        guidance: "Đếm riêng các thanh hàng chục (mỗi thanh = 10) và khối đơn vị (mỗi khối = 1) ở từng nhóm màu; màu sắc phân chia các số hạng. Tính tổng và đối chiếu từng lựa chọn, gồm cả kết quả sau dấu bằng. Không đếm mặt ô nhỏ trên thanh thành các đơn vị rời."
      };
    }
    if (/gap\s+\d+\s+lan|times as many|times as much/.test(text)) {
      return {
        name: "so sánh gấp nhiều lần",
        guidance: "Xác định đại lượng đã biết, đại lượng cần tìm và đại lượng nào gấp nhiều lần đại lượng kia. Nếu số đã biết là k lần số chưa biết, lập quan hệ số đã biết = k × số chưa biết; chọn phép tính đúng chiều, không nhân số đã biết thêm lần nữa."
      };
    }
    if (/nang khoang|khoi luong|weight|weigh|mass/.test(text)) {
      return {
        name: "ước lượng khối lượng",
        guidance: "Nhận diện vật/con vật từ văn bản và hình ảnh, rồi so sánh khối lượng thực tế hợp lý với từng lựa chọn. Đổi đơn vị nhất quán (1 kg = 1000 g); kiểm tra cả độ lớn lẫn đơn vị, không chọn chỉ vì con số nhỏ hơn."
      };
    }
    if (
      /(chuc|don vi|tens?|ones?)/.test(text) &&
      /(bang voi|equal to|equals)/.test(text)
    ) {
      return {
        name: "tách số theo hàng",
        guidance: "Đổi mỗi số ở hàng chục thành số × 10, mỗi số ở hàng đơn vị thành chính số đó; cộng tất cả rồi so sánh với biểu thức ở đề. Chỉ chọn phương án có tổng bằng nhau chính xác."
      };
    }
    if (inputCount === 1 && choiceCount === 0 && /[×*]/.test(text)) {
      return {
        name: "phép nhân điền ô trống",
        guidance: "Đọc phép nhân theo đúng vị trí ô trống. Nếu thiếu thừa số trong đẳng thức, tính tích ở vế đã biết rồi chia cho thừa số còn lại; nếu ô trống là kết quả, nhân các thừa số. Kiểm tra lại bằng phép nhân."
      };
    }
    return null;
  }

  async function askQuizPeekForAnswer(extraNote = "") {
    const apiKeys = parseApiKeys(state.quizPeekApiKeysText);
    if (apiKeys.length === 0) return null;

    const root = getQuestionRoot();
    const questionText = getQuestionTextWithDiagramLabels(root);
    const images = await collectQuestionImages(root);
    const { choices, inputs, dropdowns } = inspectInteractiveFields(root);
    const geometry = collectGeometryDragData(root);
    const dragDrop = collectDragDropData(root);

    const normalizedQuestion = normalizeDropdownText(questionText);
    const promptProfile = getQuizPromptProfile(
      questionText,
      inputs.length,
      choices.length
    );
    const detailedPrompt = `
Bạn là trợ lý giải bài tập chính xác cao. Hãy phân tích câu hỏi (cả văn bản và hình ảnh đính kèm nếu có) và trả về DUY NHẤT một đối tượng JSON hợp lệ (không markdown).
${extraNote ? `Lưu ý bổ sung: ${extraNote}` : ""}

Trước tiên, xác định dạng bài và thao tác thực tế dựa trên cả yêu cầu, hình ảnh, danh sách lựa chọn, thẻ kéo và vùng thả; không mặc định mọi bài đều là câu hỏi trắc nghiệm.
- Đếm số ô nhập thực tế. Nếu có nhiều ô, trả về đúng một giá trị riêng cho từng ô trong "input_values", theo thứ tự hiển thị; tuyệt đối không lặp lại đáp án đầu tiên để lấp ô còn thiếu. Nếu chỉ có một ô, có thể trả về một giá trị trong "input_values" hoặc đáp án đơn trong "answer". Chỉ dùng "geometry_drag" khi đề yêu cầu di chuyển điểm; không kéo điểm khi câu hỏi chỉ yêu cầu điền kết quả.
- Với điểm A trên trục số ngang hoặc dọc, nội suy giá trị từ các nhãn số theo đúng hướng và vị trí của chấm/nhãn A; tính riêng kết quả làm tròn cho từng ô nhập.
- Với câu hỏi chọn đoạn trục số biểu diễn các số làm tròn thành N tới hàng k, tính khoảng số nguyên [ceil(N - k/2), ceil(N + k/2) - 1], rồi so sánh hai đầu mút được tô màu ở từng phương án. Đây là câu hỏi chọn đáp án, không dùng công cụ "Vẽ" hoặc "geometry_drag".
- Dùng kiến thức phù hợp với cấp học thể hiện trong đề; không mặc định mọi câu đều thuộc lớp 4-5.
- Với bài toán, đọc kỹ yêu cầu, số liệu, hình vẽ và đơn vị trước khi tính.
- Phân loại tứ giác: tứ giác có 4 cạnh; hình thoi có 4 cạnh bằng nhau; hình chữ nhật có 4 góc vuông; hình vuông vừa là hình thoi vừa là hình chữ nhật. Chỉ chọn hình vuông khi có đủ dấu hiệu cả 4 cạnh bằng nhau và 4 góc vuông. Với yêu cầu "chọn tất cả", chọn mọi tên gọi đúng đồng thời, không chỉ tên cụ thể nhất.
- Hình chữ nhật: diện tích = chiều dài × chiều rộng; hình vuông: diện tích = cạnh × cạnh. Hình tam giác: diện tích = đáy × chiều cao tương ứng ÷ 2. Hình bình hành: diện tích = đáy × chiều cao vuông góc.
- Với hình thang, xác định hai đáy bằng dấu hiệu song song (ví dụ mũi tên trên cạnh), không dựa vào cạnh nằm ngang hay độ dài. Chiều cao là khoảng cách vuông góc giữa hai đáy, xác định bằng dấu góc vuông; chiều cao có thể là cạnh bên nếu cạnh đó vuông góc với hai đáy, hoặc là đoạn phụ bên trong/bên ngoài hình, nét liền hay nét đứt. Không lấy cạnh xiên làm chiều cao và không lấy nhãn số chỉ đặt gần đoạn thẳng đó nếu nó đo một đoạn khác. Không dùng công thức hình chữ nhật đáy × chiều cao cho hình thang. Tính S = (đáy 1 + đáy 2) × chiều cao ÷ 2; thay số và tính lại độc lập, giữ phần thập phân, không làm tròn trừ khi đề yêu cầu.
- Đọc nhãn theo đúng đoạn thẳng mà nhãn đo; kiểm tra dấu song song và góc vuông trước khi gán số đo. Thay đúng các số đọc được vào công thức rồi tính lại độc lập. Giữ phần thập phân khi cần, không tự làm tròn; với ô số dùng dấu chấm thập phân và chỉ nhập giá trị số, không kèm đơn vị.
- Cộng/trừ số thập phân phải thẳng hàng các hàng; đổi đơn vị diện tích theo bậc 100 (ví dụ 1 dm² = 100 cm²), không áp dụng quy đổi độ dài cho diện tích.
- Nếu hình có nhiều đoạn đo hoặc nhiều hình, đối chiếu vị trí từng nhãn với chính đoạn thẳng mà nhãn đo; chỉ tính hình được câu hỏi yêu cầu. Nếu không xác định chắc chắn đoạn nào là chiều cao, không đoán.

Nội dung câu hỏi:
${questionText}

Các lựa chọn trắc nghiệm (nếu có):
${JSON.stringify(choices)}

Các ô nhập liệu (nếu có):
${JSON.stringify(inputs)}

Các ô chọn từng hàng trong bảng (nếu có):
${JSON.stringify(dropdowns)}

Thông tin hình học kéo-thả (tọa độ chuẩn hóa 0-1000 trong SVG):
${JSON.stringify(geometry)}

Các thẻ có thể kéo và vùng thả (x/y chuẩn hóa 0-1000 tương đối với khung câu hỏi):
${JSON.stringify(dragDrop && {
      items: dragDrop.items,
      zones: dragDrop.zones
    })}

Quy tắc trả về JSON:
{
  "type": "single_choice" | "multiple_choice" | "text_input" | "dropdown_choice" | "drag_drop" | "geometry_drag" | "direction_slider" | "unknown",
  "selected_indices": [0, 1],
  "selected_labels": ["A", "B"],
  "calculation": "phép tính thay số để kiểm tra",
  "input_values": ["giá trị 1"],
  "dropdown_values": ["Có"],
  "dropdown_indices": [0],
  "drag_moves": [{"from_item_index": 1, "from_item_text": "2", "to_zone_index": 0}]
}

Giải chính xác câu hỏi trước khi chọn. selected_indices phải là chỉ số bắt đầu từ 0 trong danh sách lựa chọn phía trên (0 là lựa chọn đầu tiên). Nếu lựa chọn được ghi A/B/C, hãy điền cả selected_labels tương ứng; A tương ứng 0, B tương ứng 1, C tương ứng 2. Không trả về số thứ tự bắt đầu từ 1.
Với câu hỏi yêu cầu chọn nhiều đáp án, đọc số lượng cần chọn trong đề (ví dụ "Chọn 2 đáp án") và trả về đúng đủ số lựa chọn khác nhau trong cả selected_indices và selected_labels; không trả về một phần đáp án.

Đối với dạng bảng phân loại từng ô: dropdown_indices xác định vị trí ô theo thứ tự từ 0 trong danh sách ô chọn từng hàng; dropdown_values xác định nội dung cần chọn cho từng ô tương ứng, ví dụ ["Có", "Không"]. Phải quyết định riêng cho từng hàng, không suy ra cùng một đáp án cho toàn bảng.

Đối với bài kéo-thả thẻ/số/chữ vào khung trống: đọc điều kiện, tính đáp án trước, rồi xác định chính xác thẻ nguồn và ô đích từ danh sách bên trên. Trả "type": "drag_drop" và một drag_moves cho MỖI thẻ cần đặt, theo đúng thứ tự các ô từ trái sang phải. Ưu tiên from_item_index cùng from_item_text và to_zone_index; chỉ kéo các thẻ cần dùng, không kéo thẻ gây nhiễu. Nếu khung có ô viền nét đứt bên trong, thả vào ô trống đó; nếu nhiều ô liên tiếp thì điền đúng thứ tự chữ số. Ví dụ điều kiện "0 là hàng đơn vị, 8 là hàng chục, làm tròn đến hàng trăm thành 300" cần tạo số 280: lần lượt đặt thẻ 2, 8, 0 vào các ô từ trái sang phải, không chỉ trả về số 280.

Đối với bài hình học kéo-thả: type phải là "geometry_drag". drag_moves chứa các hành động giữ chuột trái tại điểm source và di chuyển tới target. Điểm x/y là tọa độ chuẩn hóa 0-1000 trong SVG. Ưu tiên bắt đầu từ hình tròn màu xanh/điểm tròn có thể kéo, rồi kéo đúng đến giao điểm, điểm trên đường thẳng hoặc vị trí mà đề yêu cầu.
Với trục số, đọc nhãn số và vị trí từng vạch; nếu đề yêu cầu một giá trị cụ thể, kéo chấm/điểm hiện tại tới đúng vạch mang giá trị đó, không coi các nhãn số trên trục là các lựa chọn trắc nghiệm.

Đối với dạng thanh điều hướng có mũi tên: type phải là "direction_slider". Hãy đọc yêu cầu về hướng (trái/phải, đông/tây/bắc/nam, vuông góc/so song, hoặc hướng theo đường thẳng). Dùng chuột trái giữ thanh/mũi tên rồi di chuyển thẳng theo hướng cần thiết tới điểm đích. Đặt drag_moves with from là vị trí đầu thanh/mũi tên đang nằm và to là vị trí đích của đầu mũi tên trong cùng SVG. Không chỉ mô tả hướng bằng lời; phải trả drag_moves để thao tác chuột. Chỉ trả về khi đã xác định chính xác vị trí đích.
`.trim();

    const needsDetailedPrompt =
      images.length > 0 ||
      geometry?.textLabels?.length > 0 ||
      geometry?.circles?.length > 0 ||
      dragDrop?.items?.length > 0 ||
      dragDrop?.zones?.length > 0 ||
      /dien tich|area|hinh thang|trapezoid|quadrilateral|tu giac|hinh vuong|square|number line|truc so|lam tron|rounding/.test(normalizedQuestion);
    const specializedPrompt = promptProfile
      ? `
Bạn là trợ lý giải bài tập Khan Academy. Trả lời duy nhất bằng một đối tượng JSON hợp lệ, không markdown.
${extraNote ? `Lưu ý bổ sung: ${extraNote}` : ""}
Dạng bài nhận diện: ${promptProfile.name}.
${promptProfile.guidance}

Câu hỏi: ${questionText}
Lựa chọn: ${JSON.stringify(choices)}
Ô nhập: ${JSON.stringify(inputs)}
Ô chọn: ${JSON.stringify(dropdowns)}
Nhãn và tọa độ SVG: ${JSON.stringify(geometry)}
Thẻ kéo/vùng thả: ${JSON.stringify(dragDrop && {
        items: dragDrop.items,
        zones: dragDrop.zones
      })}

Chọn đúng loại thao tác và giải trước khi trả lời. Chỉ số lựa chọn bắt đầu từ 0; nếu chọn A/B/C thì selected_labels phải khớp. Trả đúng số đáp án và số ô nhập. type phải là một trong: single_choice, multiple_choice, text_input, dropdown_choice, drag_drop, geometry_drag, direction_slider, unknown.
Định dạng JSON: {"type":"single_choice","selected_indices":[],"selected_labels":[],"calculation":"","input_values":[],"dropdown_values":[],"dropdown_indices":[],"drag_moves":[]}
`.trim()
      : "";
    const concisePrompt = `
Bạn là trợ lý giải bài tập. Giải câu hỏi và kiểm tra phép tính trước khi trả lời.
${extraNote ? `Lưu ý bổ sung: ${extraNote}` : ""}

Câu hỏi:
${questionText}

Các lựa chọn: ${JSON.stringify(choices)}
Các ô nhập: ${JSON.stringify(inputs)}
Các ô chọn: ${JSON.stringify(dropdowns)}

Trả về duy nhất JSON hợp lệ, không markdown. type phải là một trong: single_choice, multiple_choice, text_input, dropdown_choice, drag_drop, geometry_drag, direction_slider, unknown. Dùng selected_indices bắt đầu từ 0 và selected_labels tương ứng (A=0, B=1...). Chọn đúng số lượng đáp án đề yêu cầu. Với nhiều ô nhập, trả đúng một giá trị riêng cho mỗi ô trong input_values; với bảng, trả dropdown_values theo đúng thứ tự. Chỉ trả lời theo dữ liệu được cung cấp, không đoán khi chưa đủ thông tin.
Định dạng ví dụ: {"type":"single_choice","selected_indices":[],"selected_labels":[],"calculation":"","input_values":[],"dropdown_values":[],"dropdown_indices":[]}
`.trim();
    const prompt = promptProfile
      ? specializedPrompt
      : needsDetailedPrompt
        ? detailedPrompt
        : concisePrompt;

    const res = await sendMsg({
      action: "QUIZPEEK_SOLVE",
      apiKeys,
      startKeyIndex: state.quizPeekActiveKeyIndex || 0,
      model: "gemini-auto",
      prompt,
      images
    });

    if (typeof res?.activeKeyIndex === "number") {
      state.quizPeekActiveKeyIndex = res.activeKeyIndex;
      await saveState();
    }

    if (res?.rotatedCount > 0 && res?.success) {
      state.lastStatusMsg = `Đã tự chuyển sang API Key #${(res.activeKeyIndex || 0) + 1}...`;
      updateUI();
    }

    if (!res || !res.success || !res.rawText) {
      throw new Error(res?.error || "QuizPeek không nhận được phản hồi từ dịch vụ AI.");
    }

    const rawText = res.rawText;
    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const directJsonStart = cleaned.indexOf("{");
    const directJsonEnd = cleaned.lastIndexOf("}");
    if (directJsonStart >= 0 && directJsonEnd > directJsonStart) {
      return JSON.parse(cleaned.slice(directJsonStart, directJsonEnd + 1));
    }
    return JSON.parse(cleaned);
  }

  function normalizeSelectedOptionIndex(value, optionCount) {
    if (typeof value === "number" && Number.isInteger(value)) {
      if (value >= 0 && value < optionCount) return value;
    }

    const text = String(value || "").trim();
    const letterMatch = text.match(/^(?:option\s*)?([a-z])$/i);
    if (letterMatch) return letterMatch[1].toUpperCase().charCodeAt(0) - 65;

    const numberMatch = text.match(/^(?:option\s*)?(\d+)$/i);
    if (numberMatch) {
      const index = Number(numberMatch[1]);
      return Number.isInteger(index) && index >= 0 && index < optionCount ? index : -1;
    }
    return -1;
  }

  function getRequestedChoiceCount(questionText) {
    const text = normalizeDropdownText(questionText);
    const match = text.match(/(?:chon|choose|select)\s+(\d+)\s+(?:dap an|answers?|options?)/);
    return match ? Number(match[1]) : 0;
  }

  function derivePlaceValueAdditionChoice(questionText, choices) {
    const stem = normalizeDropdownText(questionText).split(/\b(?:chon|choose|select)\b/)[0];
    const target = stem.match(/(-?\d+)\s*\+\s*(-?\d+)/);
    if (!target || !Array.isArray(choices) || choices.length < 2) return null;
    const targetTotal = Number(target[1]) + Number(target[2]);
    const termPattern = /(\d+)\s*(chuc|don\s+vi|tens?|units?|ones?)/g;
    const matches = [];

    for (const choice of choices) {
      let text = normalizeDropdownText(choice.text).replace(/^[a-e]\s*[\.)]?\s*/, "");
      const terms = Array.from(text.matchAll(termPattern));
      if (terms.length < 2 || (text.match(/\+/g) || []).length !== terms.length - 1) continue;
      if ((text.match(/\d+/g) || []).length !== terms.length) continue;

      const remainder = text
        .replace(termPattern, "")
        .replace(/\b(?:va|and)\b/g, "")
        .replace(/[+,\s]/g, "");
      if (remainder) continue;

      const value = terms.reduce((sum, term) => {
        const unit = term[2];
        const multiplier = unit === "chuc" || unit === "ten" || unit === "tens" ? 10 : 1;
        return sum + Number(term[1]) * multiplier;
      }, 0);
      if (value === targetTotal) matches.push(choice.index);
    }

    return matches.length === 1
      ? { index: matches[0], total: targetTotal, expression: `${target[1]} + ${target[2]}` }
      : null;
  }

  function deriveMultiplicationInputAnswer(questionText, inputCount, choiceCount) {
    if (inputCount !== 1 || choiceCount > 0) return null;
    const text = String(questionText || "").replace(/[□▢⬜▯☐?？_]/g, " ");
    const equation = text.match(/([\d\s×*]*)=([\d\s×*]*)/);
    const parseFactors = (expression) => {
      const value = expression.trim();
      if (!value) return [];
      if (!/^[\d\s×*]+$/.test(value)) return null;
      const factors = value.split(/[×*]/).map((token) => {
        const factor = token.trim();
        return factor && /^\d+$/.test(factor) ? Number(factor) : null;
      });
      return factors.length > 0 ? factors : null;
    };
    const product = (factors) => {
      if (!factors.every((factor) => Number.isSafeInteger(factor))) return null;
      const result = factors.reduce((total, factor) => total * factor, 1);
      return Number.isSafeInteger(result) ? result : null;
    };

    if (equation) {
      const left = parseFactors(equation[1]);
      const right = parseFactors(equation[2]);
      if (left && right) {
        if (left.length === 0 && right.length > 1) return product(right);
        if (right.length === 0 && left.length > 1) return product(left);

        for (const [missingSide, knownSide] of [[left, right], [right, left]]) {
          const unknowns = missingSide.filter((factor) => factor === null).length;
          const knownProduct = product(missingSide.filter((factor) => factor !== null));
          const targetProduct = product(knownSide);
          if (
            unknowns === 1 &&
            knownProduct !== null &&
            knownProduct !== 0 &&
            knownSide.length > 0 &&
            targetProduct !== null &&
            targetProduct % knownProduct === 0
          ) {
            const answer = targetProduct / knownProduct;
            const completedSide = missingSide.map((factor) =>
              factor === null ? answer : factor
            );
            const completedProduct = product(completedSide);
            if (completedProduct === targetProduct) return answer;
          }
        }
      }
      return null;
    }

    const products = Array.from(text.matchAll(/(\d+)\s*[×*]\s*(\d+)/g));
    const numbers = text.match(/\d+/g) || [];
    return products.length === 1 && numbers.length === 2
      ? Number(products[0][1]) * Number(products[0][2])
      : null;
  }

  function normalizeSelectedOptionIndices(selection, optionCount) {
    const rawValues = Array.isArray(selection) ? selection : [selection];
    const values = rawValues.flatMap((value) => {
      if (typeof value !== "string") return [value];
      return value
        .split(/\s*(?:,|;|\||\band\b|&|\bvà\b)\s*/i)
        .map((part) => part.trim())
        .filter(Boolean);
    });
    const indices = [];
    for (const value of values) {
      const index = normalizeSelectedOptionIndex(value, optionCount);
      if (index >= 0 && index < optionCount && !indices.includes(index)) {
        indices.push(index);
      }
    }
    return indices;
  }

  function isChoiceSelected(choiceEl) {
    const control =
      choiceEl.matches('input[type="radio"], input[type="checkbox"]')
        ? choiceEl
        : choiceEl.querySelector('input[type="radio"], input[type="checkbox"]') || choiceEl;
    if (control.matches('input[type="radio"], input[type="checkbox"]')) {
      return control.checked;
    }
    const className =
      typeof control.className === "string"
        ? control.className
        : control.className?.baseVal || "";
    return (
      control.getAttribute("aria-checked") === "true" ||
      control.getAttribute("aria-pressed") === "true" ||
      control.getAttribute("aria-selected") === "true" ||
      /(?:^|[\s_-])(selected|checked)(?:$|[\s_-])/i.test(className)
    );
  }

  function getChoiceVisualSignature(choiceEl) {
    const elements = [
      choiceEl,
      ...Array.from(choiceEl.querySelectorAll("*")).slice(0, 12)
    ];
    return elements.map((el) => {
      const style = window.getComputedStyle(el);
      const className =
        typeof el.className === "string"
          ? el.className
          : el.className?.baseVal || "";
      return [
        el.tagName,
        className,
        el.getAttribute("aria-checked"),
        el.getAttribute("aria-pressed"),
        style.backgroundColor,
        style.borderColor,
        style.fill,
        style.stroke,
        style.boxShadow
      ].join(":");
    }).join("|");
  }

  function normalizeDropdownText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .replace(/đ/g, "d");
  }

  function mapDragLabelsToItems(labels, dragData) {
    const available = new Set((dragData?.items || []).map((item) => item.index));
    const indices = [];
    for (const label of labels) {
      const wanted = normalizeDropdownText(label);
      const match = dragData.items.find((item) =>
        available.has(item.index) && normalizeDropdownText(item.text) === wanted
      );
      if (!match) return [];
      available.delete(match.index);
      indices.push(match.index);
    }
    return indices;
  }

  function createDragMovesFromAnswer(plan, dragData) {
    if (!dragData?.items?.length || !dragData?.zones?.length) return [];

    const fields = [
      plan?.answer,
      plan?.answer_text,
      plan?.result,
      plan?.input_values,
      plan?.selected_labels,
      plan?.selected_options,
      plan?.calculation
    ];
    const singleDigitCards = dragData.items.some((item) => /^\d$/.test(item.text.trim()));

    for (const field of fields) {
      if (field === undefined || field === null) continue;
      const values = (Array.isArray(field) ? field : [field]).map(String);
      if (values.length > 1) {
        const exactIndices = mapDragLabelsToItems(values, dragData);
        if (exactIndices.length === values.length) {
          return exactIndices.map((index) => ({
            from_item_index: index,
            from_item_text: dragData.items[index].text,
            to_zone_index: dragData.zones[0].index
          }));
        }
      }

      const numberTokens = values
        .flatMap((value) => value.match(/\d+/g) || [])
        .sort((left, right) => right.length - left.length);
      for (const token of numberTokens) {
        const labels = singleDigitCards && token.length > 1 ? token.split("") : [token];
        const indices = mapDragLabelsToItems(labels, dragData);
        if (indices.length !== labels.length) continue;
        return indices.map((index) => ({
          from_item_index: index,
          from_item_text: dragData.items[index].text,
          to_zone_index: dragData.zones[0].index
        }));
      }
    }
    return [];
  }

  function derivePlaceValueDragMoves(questionText, dragData) {
    if (!dragData?.items?.length || !dragData?.zones?.length) return [];
    const text = normalizeDropdownText(questionText);
    const roundMatch = text.match(/lam tron den hang tram (?:thanh|duoc|la|bang)\s*(\d+)/)
      || text.match(/round(?:ing)? to the nearest hundred(?: to| is| equals)?\s*(\d+)/);
    if (!roundMatch) return [];

    const placeIndexes = { tram: 0, chuc: 1, "don vi": 2 };
    const requiredDigits = [null, null, null];
    const constraintPattern = /(\d+)\s+la\s+chu\s+so\s+hang\s+(don\s+vi|chuc|tram)/g;
    let constraint;
    while ((constraint = constraintPattern.exec(text)) !== null) {
      const place = constraint[2].replace(/\s+/g, " ");
      const index = placeIndexes[place];
      const digit = Number(constraint[1]);
      if (index === undefined || digit < 0 || digit > 9) continue;
      if (requiredDigits[index] !== null && requiredDigits[index] !== digit) return [];
      requiredDigits[index] = digit;
    }
    if (requiredDigits.every((digit) => digit === null)) return [];

    const digitItems = dragData.items.filter((item) => /^\d$/.test(item.text.trim()));
    const target = Number(roundMatch[1]);
    const solutions = new Map();
    const selected = [];
    const used = new Set();
    function search(position, number) {
      if (position === 3) {
        if (number >= 100 && Math.floor((number + 50) / 100) * 100 === target) {
          solutions.set(number, selected.slice());
        }
        return;
      }
      for (const item of digitItems) {
        if (used.has(item.index)) continue;
        const digit = Number(item.text.trim());
        if (requiredDigits[position] !== null && requiredDigits[position] !== digit) continue;
        if (position === 0 && digit === 0) continue;
        used.add(item.index);
        selected.push(item);
        search(position + 1, number * 10 + digit);
        selected.pop();
        used.delete(item.index);
      }
    }
    search(0, 0);

    if (solutions.size !== 1) return [];
    const sequence = solutions.values().next().value;
    return sequence.map((item) => ({
      from_item_index: item.index,
      from_item_text: item.text,
      to_zone_index: dragData.zones[0].index
    }));
  }

  function getRoundedNumberExtremum(questionText) {
    const text = normalizeDropdownText(questionText);
    const direction = /lon nhat|largest|greatest|biggest|maximum/.test(text)
      ? "largest"
      : /nho nhat|smallest|least|minimum/.test(text)
        ? "smallest"
        : null;
    if (!direction) return null;

    const vietnameseMatch = text.match(
      /lam tron den hang (don vi|chuc|tram|nghin|ngan)\s*(?:(?:thanh|duoc|la|bang)\s*)?(-?\d+)/
    );
    const englishMatch = text.match(
      /round(?:ed|ing|s)? to (?:the )?nearest (tens?|hundreds?|thousands?)\s*(?:(?:to|is|equals)\s*)?(-?\d+)/
    );
    const match = vietnameseMatch || englishMatch;
    if (!match) return null;
    const place = match[1];
    const roundedValue = Number(match[2]);
    const unit = place === "don vi" ? 1 :
      place === "chuc" || place.startsWith("ten") ? 10 :
        place === "tram" || place.startsWith("hundred") ? 100 : 1000;
    if (!Number.isInteger(roundedValue) || roundedValue % unit !== 0) return null;

    const smallestValue = Math.ceil(roundedValue - unit / 2);
    const largestValue = Math.ceil(roundedValue + unit / 2) - 1;
    return {
      direction,
      roundedValue,
      unit,
      value: direction === "largest" ? largestValue : smallestValue
    };
  }

  function deriveNumberLineDragMoves(questionText, geometry, root) {
    const extremum = getRoundedNumberExtremum(questionText);
    if (!extremum) return { isNumberLine: false, moves: [] };
    return {
      ...collectNumberLineDragData(root, geometry, extremum.value),
      extremum
    };
  }

  function findNumberLineAxis(candidates, minimumLabels = 5) {
    let bestAxis = { labels: [], orientation: null };
    for (const orientation of ["horizontal", "vertical"]) {
      for (const anchor of candidates) {
        const row = candidates
          .filter((item) => orientation === "horizontal"
            ? Math.abs(item.y - anchor.y) <= 10
            : Math.abs(item.x - anchor.x) <= 18)
          .sort((left, right) => orientation === "horizontal"
            ? left.x - right.x
            : left.y - right.y)
          .filter((item, index, items) =>
            index === 0 ||
            item.value !== items[index - 1].value ||
            Math.abs(
              (orientation === "horizontal" ? item.x : item.y) -
              (orientation === "horizontal" ? items[index - 1].x : items[index - 1].y)
            ) > 6
          );
        let sequence = [];
        let sequenceStep = null;
        for (const item of row) {
          const previous = sequence[sequence.length - 1];
          const step = previous ? item.value - previous.value : 0;
          const position = orientation === "horizontal" ? item.x : item.y;
          const previousPosition = orientation === "horizontal" ? previous?.x : previous?.y;
          if (
            previous &&
            step !== 0 &&
            (sequenceStep === null || step === sequenceStep) &&
            position > previousPosition + 2
          ) {
            sequenceStep = step;
            sequence.push(item);
          } else {
            if (sequence.length > bestAxis.labels.length) {
              bestAxis = { labels: sequence, orientation };
            }
            sequence = [item];
            sequenceStep = null;
          }
        }
        if (sequence.length > bestAxis.labels.length) {
          bestAxis = { labels: sequence, orientation };
        }
      }
    }
    return bestAxis.labels.length >= minimumLabels
      ? bestAxis
      : { labels: [], orientation: null };
  }

  function collectNumberLineAxis(root, geometry, minimumLabels = 5) {
    const candidates = [];
    const seen = new Set();
    const addLabel = (candidate) => {
      const key = `${candidate.value}:${Math.round(candidate.x / 4)}:${Math.round(candidate.y / 4)}`;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(candidate);
    };

    for (const el of root.querySelectorAll("*")) {
      const tagName = el.tagName.toLowerCase();
      const isSvgText = tagName === "text" || tagName === "tspan";
      if (!isSvgText && el.children.length > 0) continue;
      const text = (isSvgText ? el.textContent : el.innerText || el.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!/^\d{1,4}$/.test(text) || el.getClientRects().length === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      addLabel({
        value: Number(text),
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2
      });
    }

    if (geometry?.viewport) {
      for (const item of geometry.textLabels || []) {
        if (!/^\d{1,4}$/.test(item.text.trim())) continue;
        addLabel({
          value: Number(item.text.trim()),
          x: geometry.viewport.left + (item.x / 1000) * geometry.viewport.width,
          y: geometry.viewport.top + (item.y / 1000) * geometry.viewport.height
        });
      }
    }
    return findNumberLineAxis(candidates, minimumLabels);
  }

  function findNumberLineMarkerOnAxis(root, axis, colorMatcher, positionMargin = 24) {
    const { labels, orientation } = axis;
    if (labels.length < 2) return null;
    const centerX = labels.reduce((sum, item) => sum + item.x, 0) / labels.length;
    const minPosition = Math.min(...labels.map((item) =>
      orientation === "horizontal" ? item.x : item.y
    )) - positionMargin;
    const maxPosition = Math.max(...labels.map((item) =>
      orientation === "horizontal" ? item.x : item.y
    )) + positionMargin;
    const centerY = labels.reduce((sum, item) => sum + item.y, 0) / labels.length;
    const markers = [];

    for (const el of root.querySelectorAll("circle, ellipse, path, rect, *")) {
      const rect = el.getBoundingClientRect();
      if (
        rect.width < 5 || rect.height < 5 ||
        rect.width > 40 || rect.height > 40 ||
        Math.abs(rect.width - rect.height) > 12
      ) continue;

      const style = window.getComputedStyle(el);
      const tagName = el.tagName.toLowerCase();
      const isSvgPoint = tagName === "circle" || tagName === "ellipse";
      const isCompactSvgPoint = el.namespaceURI === "http://www.w3.org/2000/svg" &&
        (tagName === "path" || tagName === "rect") &&
        Math.max(rect.width, rect.height) / Math.min(rect.width, rect.height) <= 1.3;
      const isRoundHtmlPoint = !isSvgPoint &&
        /50%/.test(style.borderRadius || "") &&
        rect.width >= 7 && rect.height >= 7;
      if (!isSvgPoint && !isCompactSvgPoint && !isRoundHtmlPoint) continue;
      if (![
        style.fill,
        style.stroke,
        style.backgroundColor,
        style.borderColor,
        el.getAttribute("fill"),
        el.getAttribute("stroke")
      ].some(colorMatcher)) continue;

      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const position = orientation === "horizontal" ? x : y;
      if (position < minPosition || position > maxPosition) continue;
      if (orientation === "horizontal") {
        if (y < centerY - 80 || y > centerY - 5) continue;
        markers.push({ x, y, score: Math.abs((centerY - y) - 20) });
      } else {
        if (x < centerX - 80 || x > centerX + 140) continue;
        markers.push({ x, y, score: Math.abs(Math.abs(x - centerX) - 28) });
      }
    }
    return markers.sort((left, right) => left.score - right.score)[0] || null;
  }

  function getNumberLineTargetValue(questionText) {
    const text = normalizeDropdownText(questionText);
    if (!/(di chuyen|keo|move|drag)/.test(text) || !/(truc so|number line)/.test(text)) {
      return null;
    }
    const match = text.match(
      /(?:bieu dien so|represent(?:ing)?(?: the)?(?: number)?|number line at)\s*(-?\d+(?:[.,]\d+)?)/
    );
    if (!match) return null;
    const value = Number(match[1].replace(",", "."));
    return Number.isFinite(value) ? value : null;
  }

  function getNumberLinePositionForValue(axis, value) {
    const coordinate = axis.orientation === "horizontal" ? "x" : "y";
    for (let index = 0; index < axis.labels.length - 1; index += 1) {
      const first = axis.labels[index];
      const second = axis.labels[index + 1];
      const valueSpan = second.value - first.value;
      if (valueSpan === 0) continue;
      const fraction = (value - first.value) / valueSpan;
      if (fraction < 0 || fraction > 1) continue;
      return first[coordinate] + fraction * (second[coordinate] - first[coordinate]);
    }
    return null;
  }

  function deriveNumberLineTargetDragMoves(questionText, root, geometry) {
    const targetValue = getNumberLineTargetValue(questionText);
    if (targetValue === null) return { isNumberLine: false, targetValue: null, moves: [] };

    const axis = collectNumberLineAxis(root, geometry, 2);
    if (axis.labels.length < 2) return { isNumberLine: true, targetValue, moves: [] };
    const targetPosition = getNumberLinePositionForValue(axis, targetValue);
    if (!Number.isFinite(targetPosition)) return { isNumberLine: true, targetValue, moves: [] };

    let marker = findNumberLineMarkerOnAxis(root, axis, isBlueColor, 80);
    if (!marker && geometry?.viewport) {
      const bluePoint = (geometry.circles || []).find((circle) =>
        isBlueColor(circle.fill) || isBlueColor(circle.stroke)
      ) || (geometry.circles?.length === 1 ? geometry.circles[0] : null);
      if (bluePoint) {
        marker = {
          x: geometry.viewport.left + (bluePoint.x / 1000) * geometry.viewport.width,
          y: geometry.viewport.top + (bluePoint.y / 1000) * geometry.viewport.height
        };
      }
    }
    if (!marker) return { isNumberLine: true, targetValue, moves: [] };

    return {
      isNumberLine: true,
      targetValue,
      moves: [{
        coordinate_space: "viewport",
        from: { x: marker.x, y: marker.y },
        to: axis.orientation === "horizontal"
          ? { x: targetPosition, y: marker.y }
          : { x: marker.x, y: targetPosition }
      }]
    };
  }

  function findNumberLinePointLabelOnAxis(root, axis, geometry, label, colorMatcher) {
    const { labels, orientation } = axis;
    const centerX = labels.reduce((sum, item) => sum + item.x, 0) / labels.length;
    const centerY = labels.reduce((sum, item) => sum + item.y, 0) / labels.length;
    const minPosition = Math.min(...labels.map((item) =>
      orientation === "horizontal" ? item.x : item.y
    )) - 24;
    const maxPosition = Math.max(...labels.map((item) =>
      orientation === "horizontal" ? item.x : item.y
    )) + 24;
    const candidates = [];

    for (const el of root.querySelectorAll("*")) {
      const tagName = el.tagName.toLowerCase();
      const isSvgText = tagName === "text" || tagName === "tspan";
      if (!isSvgText && el.children.length > 0) continue;
      const text = (isSvgText ? el.textContent : el.innerText || el.textContent || "").trim();
      if (normalizeDropdownText(text) !== normalizeDropdownText(label) || el.getClientRects().length === 0) continue;
      const style = window.getComputedStyle(el);
      if (![style.color, style.fill, style.stroke].some(colorMatcher)) continue;
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const position = orientation === "horizontal" ? x : y;
      if (position < minPosition || position > maxPosition) continue;
      if (orientation === "horizontal") {
        if (y < centerY - 80 || y > centerY - 5) continue;
        candidates.push({ x, y, score: Math.abs((centerY - y) - 28) });
      } else {
        if (x < centerX - 80 || x > centerX + 140) continue;
        candidates.push({ x, y, score: Math.abs(x - (centerX + 28)) });
      }
    }

    const pointLabel = candidates.sort((left, right) => left.score - right.score)[0];
    if (pointLabel) return pointLabel;

    if (geometry?.viewport) {
      const svgLabel = (geometry.textLabels || []).find((item) =>
        normalizeDropdownText(item.text) === normalizeDropdownText(label)
      );
      if (svgLabel) {
        return {
          x: geometry.viewport.left + (svgLabel.x / 1000) * geometry.viewport.width,
          y: geometry.viewport.top + (svgLabel.y / 1000) * geometry.viewport.height
        };
      }
    }
    return null;
  }

  function getNumberLineValueAtPosition(axis, position) {
    const coordinate = axis.orientation === "horizontal" ? "x" : "y";
    for (let index = 0; index < axis.labels.length - 1; index += 1) {
      const first = axis.labels[index];
      const second = axis.labels[index + 1];
      const start = first[coordinate];
      const end = second[coordinate];
      if (position < start || position > end || end <= start) continue;
      const fraction = (position - start) / (end - start);
      return first.value + fraction * (second.value - first.value);
    }
    return null;
  }

  function hasTrapezoidAreaCue(questionText, geometry) {
    if (!/dien tich|area/.test(normalizeDropdownText(questionText))) return false;
    const dimensionPattern =
      /^(-?\d+(?:[.,]\d+)?)(?:\s*(mm|cm|m|km|in|ft))?$/i;
    const dimensions = [];
    for (const label of geometry?.textLabels || []) {
      const match = String(label.text || "").trim().match(dimensionPattern);
      if (!match) continue;
      const value = Number(match[1].replace(",", "."));
      if (!Number.isFinite(value) || value <= 0) continue;
      if (!dimensions.some((item) =>
        item.value === value &&
        Math.abs(item.x - label.x) <= 40 &&
        Math.abs(item.y - label.y) <= 40
      )) {
        dimensions.push({ value, x: label.x, y: label.y });
      }
    }

    const hasVerticalDashedHeight = (geometry?.dashedLines || []).some((line) => {
      const dx = Math.abs(line.to.x - line.from.x);
      const dy = Math.abs(line.to.y - line.from.y);
      return dy >= 120 && dx <= Math.max(20, dy * 0.12);
    });
    return dimensions.length >= 3 && hasVerticalDashedHeight;
  }

  function getRoundingInterval(questionText) {
    const text = normalizeDropdownText(questionText);
    const vietnameseUnit = text.match(/lam tron den hang (don vi|chuc|tram|nghin|ngan)/);
    const englishUnit = text.match(/nearest (ones?|tens?|hundreds?|thousands?)/);
    const unitName = vietnameseUnit?.[1] || englishUnit?.[1];
    if (!unitName) return null;

    const vietnameseTarget = text.match(/lam tron thanh\s*(-?\d+)/);
    const englishTarget = text.match(/round(?:ed|ing|s)? to\s*(-?\d+)/)
      || text.match(/nearest (?:ones?|tens?|hundreds?|thousands?) (?:to|is|equals)\s*(-?\d+)/);
    const roundedValue = Number(vietnameseTarget?.[1] || englishTarget?.[1]);
    const unit = unitName === "don vi" || unitName.startsWith("one") ? 1 :
      unitName === "chuc" || unitName.startsWith("ten") ? 10 :
        unitName === "tram" || unitName.startsWith("hundred") ? 100 : 1000;
    if (!Number.isInteger(roundedValue) || roundedValue % unit !== 0) return null;

    return {
      roundedValue,
      unit,
      minimum: Math.ceil(roundedValue - unit / 2),
      maximum: Math.ceil(roundedValue + unit / 2) - 1
    };
  }

  function getChoiceDiagramRegion(choiceEl, root) {
    for (let el = choiceEl, depth = 0; el && el !== root && depth < 6; el = el.parentElement, depth += 1) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 180 && rect.height >= 50 && rect.height <= 260) return el;
    }
    return choiceEl;
  }

  function getHighlightedNumberLineLabels(region) {
    const labels = [];
    const seen = new Set();
    for (const el of region.querySelectorAll("*")) {
      const tagName = el.tagName.toLowerCase();
      const isSvgText = tagName === "text" || tagName === "tspan";
      if (!isSvgText && el.children.length > 0) continue;
      const text = (isSvgText ? el.textContent : el.innerText || el.textContent || "")
        .replace(/[,\s]/g, "")
        .trim();
      if (!/^\d{1,6}$/.test(text) || el.getClientRects().length === 0) continue;
      const style = window.getComputedStyle(el);
      if (![style.color, style.fill, style.stroke, el.getAttribute("fill")].some(isBlueColor)) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      const label = {
        value: Number(text),
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2
      };
      const key = `${label.value}:${Math.round(label.x / 4)}:${Math.round(label.y / 4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(label);
    }
    return labels;
  }

  function deriveNumberLineRoundingIntervalChoice(questionText, root, choiceEls) {
    if (!Array.isArray(choiceEls) || choiceEls.length < 2) return -1;
    const interval = getRoundingInterval(questionText);
    if (!interval) return -1;

    const matches = new Map();
    choiceEls.forEach((choiceEl, index) => {
      const region = getChoiceDiagramRegion(choiceEl, root);
      const labels = getHighlightedNumberLineLabels(region);
      if (labels.length < 2) return;
      const values = labels.map((label) => label.value);
      if (
        Math.min(...values) === interval.minimum &&
        Math.max(...values) === interval.maximum
      ) {
        const rect = region.getBoundingClientRect();
        const rowKey = Math.round((rect.top + rect.height / 2) / 10);
        const score = choiceEl.matches('input[type="radio"], input[type="checkbox"]')
          ? 0
          : choiceEl.querySelector('input[type="radio"], input[type="checkbox"]')
            ? 1
            : choiceEl.matches('[role="radio"], [role="checkbox"], button')
              ? 2
              : 3;
        const current = matches.get(rowKey);
        if (!current || score < current.score) matches.set(rowKey, { index, score });
      }
    });
    return matches.size === 1 ? Array.from(matches.values())[0].index : -1;
  }

  function deriveNumberLineRoundingAnswers(questionText, root, geometry) {
    const text = normalizeDropdownText(questionText);
    const units = [];
    const explicitValues = [];
    const vietnameseRequests =
      /lam tron(?:\s+so(?:\s+tai diem a)?)?(?:\s+(-?\d+(?:[.,]\d+)?))?\s+den hang (don vi|chuc|tram|nghin|ngan)/g;
    let match;
    while ((match = vietnameseRequests.exec(text)) !== null) {
      const unitName = match[2];
      units.push(unitName === "don vi" ? 1 : unitName === "chuc" ? 10 : unitName === "tram" ? 100 : 1000);
      explicitValues.push(match[1] ? Number(match[1].replace(",", ".")) : null);
    }
    if (units.length === 0) {
      const englishRequests =
        /round(?:ed|ing|s)?(?:\s+the)?(?:\s+number)?(?:\s+(-?\d+(?:[.,]\d+)?))?\s+to (?:the )?nearest (ten|tens|hundred|hundreds|thousand|thousands)/g;
      while ((match = englishRequests.exec(text)) !== null) {
        const unitName = match[2];
        units.push(unitName.startsWith("ten") ? 10 : unitName.startsWith("hundred") ? 100 : 1000);
        explicitValues.push(match[1] ? Number(match[1].replace(",", ".")) : null);
      }
    }
    const targetValue = getNumberLineTargetValue(questionText);
    if (units.length === 0 && targetValue !== null) {
      const vietnameseUnit = text.match(/hang (don vi|chuc|tram|nghin|ngan)/);
      const englishUnit = text.match(/nearest (ten|tens|hundred|hundreds|thousand|thousands)/);
      const unitName = vietnameseUnit?.[1] || englishUnit?.[1];
      if (unitName) {
        units.push(
          unitName === "don vi" ? 1 :
            unitName.startsWith("ten") ? 10 :
              unitName.startsWith("chuc") ? 10 :
                unitName.startsWith("hundred") ? 100 :
                  unitName.startsWith("tram") ? 100 :
                    unitName.startsWith("thousand") || unitName.startsWith("nghin") ||
                    unitName.startsWith("ngan") ? 1000 : 1
        );
        explicitValues.push(targetValue);
      }
    }
    if (units.length === 0) return null;

    let value = explicitValues.find((item) => Number.isFinite(item));
    if (!Number.isFinite(value) && targetValue !== null) value = targetValue;
    if (!Number.isFinite(value)) {
      const minimumLabels = /truc so|number line/.test(text) ? 2 : 5;
      const axis = collectNumberLineAxis(root, geometry, minimumLabels);
      if (axis.labels.length < 2) return null;
      let marker = findNumberLineMarkerOnAxis(root, axis, isRedColor);
      if (!marker) {
        marker = findNumberLinePointLabelOnAxis(root, axis, geometry, "A", isRedColor);
      }
      if (!marker && geometry?.viewport) {
        const redPoint = geometry.circles.find((circle) =>
          isRedColor(circle.fill) || isRedColor(circle.stroke)
        );
        if (redPoint) {
          marker = {
            x: geometry.viewport.left + (redPoint.x / 1000) * geometry.viewport.width,
            y: geometry.viewport.top + (redPoint.y / 1000) * geometry.viewport.height
          };
        }
      }
      if (!marker) return null;

      const position = axis.orientation === "horizontal" ? marker.x : marker.y;
      value = getNumberLineValueAtPosition(axis, position);
    }
    if (!Number.isFinite(value)) return null;
    return {
      value,
      answers: units.map((unit) => Math.round(value / unit) * unit)
    };
  }

  function leftClickElement(el) {
    if (!el) return;
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, buttons: 1 }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0, buttons: 0 }));
    el.click();
  }

  async function setDropdownAnswers(dropdownEls, plan) {
    if (!Array.isArray(dropdownEls) || dropdownEls.length === 0) return false;

    const values = Array.isArray(plan?.dropdown_values) ? plan.dropdown_values : [];
    const indices = Array.isArray(plan?.dropdown_indices) ? plan.dropdown_indices : [];
    if (values.length === 0) return false;

    let selectedCount = 0;
    for (let valuePosition = 0; valuePosition < values.length; valuePosition += 1) {
      const targetIndex = Number.isInteger(indices[valuePosition])
        ? indices[valuePosition]
        : valuePosition;
      const el = dropdownEls[targetIndex];
      if (!el) continue;

      const wanted = normalizeDropdownText(values[valuePosition]);
      if (el.tagName === "SELECT") {
        const options = Array.from(el.options);
        const match = options.find((option) => normalizeDropdownText(option.text) === wanted)
          || options.find((option) => normalizeDropdownText(option.text).includes(wanted));
        if (match) {
          el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, buttons: 1 }));
          el.value = match.value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0, buttons: 0 }));
          selectedCount += 1;
        }
        continue;
      }

      leftClickElement(el);
      await sleep(180);

      const candidates = Array.from(document.querySelectorAll(
        '[role="option"], [role="menuitemradio"], [role="menuitem"]'
      )).filter((option) => option.offsetParent !== null);
      const match = candidates.find((option) => normalizeDropdownText(option.innerText || option.getAttribute("aria-label")) === wanted)
        || candidates.find((option) => normalizeDropdownText(option.innerText || option.getAttribute("aria-label")).includes(wanted));
      if (match) {
        leftClickElement(match);
        selectedCount += 1;
        await sleep(180);
      }
    }

    return selectedCount > 0;
  }

  function sendTrustedDrag(fromX, fromY, toX, toY) {
    const request = {
      from: { x: fromX, y: fromY },
      to: { x: toX, y: toY }
    };
    if (typeof desktopBridge?.dragMouse === "function") {
      return desktopBridge.dragMouse(request);
    }
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ action: "DRAG_MOUSE", ...request }, (response) => {
          const error = chrome.runtime.lastError;
          if (error) {
            reject(new Error(error.message));
          } else if (!response?.success) {
            reject(new Error(response?.error || "Không nhận được xác nhận kéo chuột."));
          } else {
            resolve(response);
          }
        });
      });
    }
    return null;
  }

  async function sendTrustedClick(el) {
    if (!el) throw new Error("Không tìm thấy nút cần bấm.");
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      throw new Error("Nút cần bấm không hiển thị.");
    }

    if (
      rect.left < 0 || rect.top < 0 ||
      rect.right > window.innerWidth || rect.bottom > window.innerHeight
    ) {
      el.scrollIntoView({ block: "center", inline: "center" });
      await sleep(100);
    }
    const updatedRect = el.getBoundingClientRect();
    const point = {
      x: updatedRect.left + updatedRect.width / 2,
      y: updatedRect.top + updatedRect.height / 2
    };

    if (typeof desktopBridge?.clickMouse === "function") {
      const response = await desktopBridge.clickMouse(point);
      if (!response?.success) {
        throw new Error(response?.error || "Không nhận được xác nhận bấm chuột thật.");
      }
      return;
    }

    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ action: "CLICK_MOUSE", ...point }, (response) => {
          const error = chrome.runtime.lastError;
          if (error) {
            reject(new Error(error.message));
          } else if (!response?.success) {
            reject(new Error(response?.error || "Không nhận được xác nhận bấm chuột thật."));
          } else {
            resolve();
          }
        });
      });
      return;
    }

    throw new Error("Không có cầu nối bấm chuột thật.");
  }

  async function executeGeometryDragMoves(plan) {
    const moves = Array.isArray(plan?.drag_moves) ? plan.drag_moves : [];
    if (moves.length === 0) return false;

    const root = getQuestionRoot();
    const geometry = collectGeometryDragData(root);
    let dragDrop = collectDragDropData(root);
    if (!geometry?.viewport && !dragDrop?.viewport) return false;
    const plannedItems = dragDrop?.items || [];
    const plannedItemElements = dragDrop?.itemElements || [];
    const plannedZones = dragDrop?.zones || [];
    const plannedZoneElements = dragDrop?.zoneElements || [];
    let completed = 0;

    for (const move of moves) {
      let sourceElement = null;
      let targetElement = null;
      let fromX;
      let fromY;
      let toX;
      let toY;

      const sourceIndex = Number.isInteger(move?.from_item_index)
        ? move.from_item_index
        : plannedItems.findIndex((item) =>
          move?.from_item_text &&
          normalizeDropdownText(item.text) === normalizeDropdownText(move.from_item_text)
        );
      if (sourceIndex >= 0 && sourceIndex < plannedItemElements.length) {
        sourceElement = plannedItemElements[sourceIndex];
        const zoneIndex = Number.isInteger(move?.to_zone_index) ? move.to_zone_index : 0;
        targetElement = plannedZoneElements[zoneIndex] || null;

        if (!sourceElement?.isConnected || !targetElement?.isConnected) {
          dragDrop = collectDragDropData(getQuestionRoot());
          if (!sourceElement?.isConnected) {
            const wantedText = move?.from_item_text || plannedItems[sourceIndex]?.text;
            const matchIndex = dragDrop?.items.findIndex((item) =>
              normalizeDropdownText(item.text) === normalizeDropdownText(wantedText)
            );
            sourceElement = matchIndex >= 0 ? dragDrop.itemElements[matchIndex] : null;
          }
          if (!targetElement?.isConnected) {
            targetElement = dragDrop?.zoneElements[zoneIndex] || null;
          }
        }

        if (sourceElement && targetElement) {
          const sourceRect = sourceElement.getBoundingClientRect();
          const targetRect = targetElement.getBoundingClientRect();
          fromX = sourceRect.left + sourceRect.width / 2;
          fromY = sourceRect.top + sourceRect.height / 2;
          toX = targetRect.left + targetRect.width / 2;
          toY = targetRect.top + targetRect.height / 2;
        }
      } else {
        const from = move?.from || move?.source;
        const to = move?.to || move?.target;
        const viewport = plan?.type === "drag_drop"
          ? dragDrop?.viewport
          : geometry?.viewport || dragDrop?.viewport;
        if (!from || !to || !viewport) continue;

        if (move.coordinate_space === "viewport") {
          fromX = Number(from.x);
          fromY = Number(from.y);
          toX = Number(to.x);
          toY = Number(to.y);
        } else {
          fromX = from.x >= 0 && from.x <= 1000
            ? viewport.left + (Number(from.x) / 1000) * viewport.width
            : Number(from.x);
          fromY = from.y >= 0 && from.y <= 1000
            ? viewport.top + (Number(from.y) / 1000) * viewport.height
            : Number(from.y);
          toX = to.x >= 0 && to.x <= 1000
            ? viewport.left + (Number(to.x) / 1000) * viewport.width
            : Number(to.x);
          toY = to.y >= 0 && to.y <= 1000
            ? viewport.top + (Number(to.y) / 1000) * viewport.height
            : Number(to.y);
        }
      }

      if (![fromX, fromY, toX, toY].every(Number.isFinite)) continue;

      try {
        const trustedDrag = await sendTrustedDrag(fromX, fromY, toX, toY);
        if (trustedDrag) {
          if (!trustedDrag.success) {
            throw new Error(trustedDrag.error || "Không thể kéo bằng chuột thật.");
          }
          completed += 1;
          await sleep(300);
          continue;
        }
      } catch (error) {
        state.lastStatusMsg = `Không thể kéo bằng chuột thật: ${error.message}`;
        updateUI();
        return false;
      }

      const sourceHit = document.elementFromPoint(fromX, fromY);
      const targetHit = document.elementFromPoint(toX, toY);
      const sourceTarget = sourceElement?.contains(sourceHit) ? sourceHit : sourceElement || sourceHit || document;
      const dropTarget = targetElement?.contains(targetHit) ? targetHit : targetElement || targetHit || sourceTarget;

      if (sourceTarget.draggable || sourceTarget.closest?.('[draggable="true"]')) {
        const dragSource = sourceTarget.closest?.('[draggable="true"]') || sourceTarget;
        const dataTransfer = new DataTransfer();
        const dragEvent = (type, x, y) => new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: type === "dragend" || type === "drop" ? 0 : 1
        });
        dragSource.dispatchEvent(dragEvent("dragstart", fromX, fromY));
        dropTarget.dispatchEvent(dragEvent("dragenter", toX, toY));
        dropTarget.dispatchEvent(dragEvent("dragover", toX, toY));
        dropTarget.dispatchEvent(dragEvent("drop", toX, toY));
        dragSource.dispatchEvent(dragEvent("dragend", toX, toY));
      } else {
        sourceTarget.dispatchEvent(new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons: 1,
          clientX: fromX,
          clientY: fromY
        }));
        document.dispatchEvent(new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons: 1,
          clientX: fromX,
          clientY: fromY
        }));
        sourceTarget.dispatchEvent(new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          clientX: fromX,
          clientY: fromY
        }));

        for (let step = 1; step <= 12; step += 1) {
          const ratio = step / 12;
          const x = fromX + (toX - fromX) * ratio;
          const y = fromY + (toY - fromY) * ratio;
          const moveElement = document.elementFromPoint(x, y) || dropTarget;
          moveElement.dispatchEvent(new PointerEvent("pointermove", {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: x,
            clientY: y
          }));
          document.dispatchEvent(new MouseEvent("mousemove", {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            clientX: x,
            clientY: y
          }));
          await sleep(40);
        }

        dropTarget.dispatchEvent(new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons: 0,
          clientX: toX,
          clientY: toY
        }));
        document.dispatchEvent(new MouseEvent("mouseup", {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 0,
          clientX: toX,
          clientY: toY
        }));
        sourceTarget.dispatchEvent(new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 0,
          clientX: toX,
          clientY: toY
        }));
      }

      completed += 1;
      await sleep(300);
    }

    return completed > 0;
  }

  function getInputAnswerValues(plan, inputCount) {
    if (!Number.isInteger(inputCount) || inputCount < 1) return [];
    const scalarAnswer = plan?.answer ?? plan?.answer_text ?? plan?.result;
    const values = Array.isArray(plan?.input_values)
      ? plan.input_values
      : inputCount === 1 &&
        (typeof scalarAnswer === "string" ||
          (typeof scalarAnswer === "number" && Number.isFinite(scalarAnswer)))
        ? [scalarAnswer]
        : [];
    return values.length === inputCount &&
      values.every((value) =>
        (typeof value === "string" && value.trim().length > 0) ||
        (typeof value === "number" && Number.isFinite(value))
      )
      ? values
      : [];
  }

  function evaluateArithmeticExpression(expression) {
    const compact = String(expression || "")
      .replace(/\\(?:dfrac|tfrac|frac)\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "(($1)/($2))")
      .replace(/\\(?:times|cdot)/g, "*")
      .replace(/\\div/g, "/")
      .replace(/\\(?:left|right)\b/g, "")
      .replace(/\\[,;!]/g, "")
      .replace(/½/g, "(1/2)")
      .replace(/⅓/g, "(1/3)")
      .replace(/⅔/g, "(2/3)")
      .replace(/¼/g, "(1/4)")
      .replace(/¾/g, "(3/4)")
      .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
      .replace(/,/g, ".")
      .replace(/[×·⋅]/g, "*")
      .replace(/[÷]/g, "/")
      .replace(/[−–]/g, "-")
      .replace(/\s+/g, "");
    if (!compact || /[^0-9.+\-*/()]/.test(compact)) return null;

    const tokens = compact.match(/\d+(?:\.\d+)?|[()+\-*/]/g);
    if (!tokens || tokens.join("") !== compact) return null;
    let position = 0;

    function parseFactor() {
      let sign = 1;
      while (tokens[position] === "+" || tokens[position] === "-") {
        if (tokens[position] === "-") sign *= -1;
        position += 1;
      }

      if (tokens[position] === "(") {
        position += 1;
        const value = parseExpression();
        if (value === null || tokens[position] !== ")") return null;
        position += 1;
        return sign * value;
      }

      const value = Number(tokens[position]);
      if (!Number.isFinite(value)) return null;
      position += 1;
      return sign * value;
    }

    function parseTerm() {
      let value = parseFactor();
      if (value === null) return null;
      while (tokens[position] === "*" || tokens[position] === "/") {
        const operator = tokens[position];
        position += 1;
        const next = parseFactor();
        if (next === null || (operator === "/" && next === 0)) return null;
        value = operator === "*" ? value * next : value / next;
      }
      return value;
    }

    function parseExpression() {
      let value = parseTerm();
      if (value === null) return null;
      while (tokens[position] === "+" || tokens[position] === "-") {
        const operator = tokens[position];
        position += 1;
        const next = parseTerm();
        if (next === null) return null;
        value = operator === "+" ? value + next : value - next;
      }
      return value;
    }

    const value = parseExpression();
    if (position !== tokens.length || !Number.isFinite(value) || value <= 0) return null;
    return Math.abs(value) <= 1000000
      ? Math.round(value * 1000000000) / 1000000000
      : value;
  }

  function hasTrapezoidAreaFormula(calculation) {
    const text = String(calculation || "")
      .replace(/\\(?:dfrac|tfrac|frac)\s*\{\s*1\s*\}\s*\{\s*2\s*\}/g, "1/2")
      .replace(/\\div|÷/g, "/")
      .replace(/½/g, "1/2");
    const hasTwoBases = /\d+(?:[.,]\d+)?\s*\+\s*\d/.test(text);
    const hasHalf = /(?:\/\s*2|0[.,]5\b)/.test(text);
    return hasTwoBases && hasHalf;
  }

  function deriveExactAreaCalculationValue(
    calculation,
    questionText,
    inputCount,
    choiceCount,
    requireTrapezoidFormula = false
  ) {
    if (
      inputCount !== 1 ||
      choiceCount > 0 ||
      !/dien tich|area/.test(normalizeDropdownText(questionText))
    ) {
      return null;
    }

    const text = String(calculation || "").trim();
    if (!text) return null;
    const parts = text.split(/[=;]/);
    const candidates = parts.slice(0, -1).reverse();
    candidates.push(parts[parts.length - 1], text);
    for (const candidate of candidates) {
      const expression = candidate.split(":").pop().trim();
      if (!/[+\-*/×·⋅÷]/.test(expression)) continue;
      if (requireTrapezoidFormula && !hasTrapezoidAreaFormula(expression)) continue;
      const value = evaluateArithmeticExpression(expression);
      if (value !== null) return value;
    }
    return null;
  }

  async function autoAnswerCurrentQuestion(retryNote = "") {
    const root = getQuestionRoot();
    const fields = inspectInteractiveFields(root);
    const { choiceEls, dropdownEls } = fields;
    let inputEls = fields.inputEls;
    const questionText = getQuestionTextWithDiagramLabels(root);
    const placeValueChoice = derivePlaceValueAdditionChoice(questionText, fields.choices);
    if (placeValueChoice && choiceEls[placeValueChoice.index]) {
      const choiceEl = choiceEls[placeValueChoice.index];
      const target = choiceEl.matches('input[type="radio"], input[type="checkbox"]')
        ? choiceEl
        : choiceEl.querySelector('input[type="radio"], input[type="checkbox"]') || choiceEl;
      target.click();
      state.lastStatusMsg =
        `QuizPeek tính được ${placeValueChoice.expression} = ${placeValueChoice.total}; đã chọn phương án ${String.fromCharCode(65 + placeValueChoice.index)}.`;
      updateUI();
      return true;
    }

    const numberComparison = deriveNumberComparisonMatrix(
      questionText,
      root,
      choiceEls
    );
    const comparisonTarget = getNumberComparisonTarget(questionText);
    const isPerRowComparison =
      comparisonTarget &&
      /moi so|each number|each of these/.test(
        normalizeDropdownText(questionText)
      );
    if (numberComparison?.error) {
      state.lastStatusMsg = numberComparison.error;
      updateUI();
      return false;
    }
    if (isPerRowComparison && !numberComparison?.answers?.length) {
      state.lastStatusMsg =
        `Đã nhận diện bảng so sánh với ${comparisonTarget.value}, nhưng chưa đọc đủ số và ô chọn của từng hàng; QuizPeek dừng để tránh chọn sai.`;
      updateUI();
      return false;
    }
    if (numberComparison?.answers.length > 0) {
      for (const answer of numberComparison.answers) {
        const control = answer.control;
        if (!control.isConnected) {
          state.lastStatusMsg =
            "Bảng lựa chọn đã thay đổi khi đang trả lời; hãy thử lại câu hỏi.";
          updateUI();
          return false;
        }
        if (!isChoiceSelected(control)) {
          const target =
            control.matches('input[type="radio"], input[type="checkbox"]')
              ? control
              : control.querySelector('input[type="radio"], input[type="checkbox"]') ||
                control;
          target.click();
          await sleep(150);
          const selectionConfirmed =
            isChoiceSelected(control) ||
            (answer.visualOnly &&
              answer.visualSignature !== getChoiceVisualSignature(control));
          if (!selectionConfirmed) {
            state.lastStatusMsg =
              `QuizPeek đã xác định số ${answer.value} nhưng chưa chọn được ô trong bảng.`;
            updateUI();
            return false;
          }
        }
      }

      const comparisons = numberComparison.answers
        .map(({ value, relation }) =>
          `${value} ${relation === "less" ? "<" : ">"} ${numberComparison.target}`
        )
        .join(", ");
      state.lastStatusMsg =
        `QuizPeek đã so sánh từng hàng với ${numberComparison.target}: ${comparisons}.`;
      updateUI();
      return true;
    }

    const multiplicationAnswer = deriveMultiplicationInputAnswer(
      questionText,
      inputEls.length,
      choiceEls.length
    );
    if (multiplicationAnswer !== null) {
      setReactInputValue(inputEls[0], multiplicationAnswer);
      state.lastStatusMsg = `QuizPeek tính nhanh được ${multiplicationAnswer} bằng phép nhân.`;
      updateUI();
      return true;
    }

    const intervalChoiceIndex = deriveNumberLineRoundingIntervalChoice(
      questionText,
      root,
      choiceEls
    );
    if (intervalChoiceIndex >= 0 && choiceEls[intervalChoiceIndex]) {
      const choiceEl = choiceEls[intervalChoiceIndex];
      const target = choiceEl.matches('input[type="radio"], input[type="checkbox"]')
        ? choiceEl
        : choiceEl.querySelector('input[type="radio"], input[type="checkbox"]') || choiceEl;
      target.click();
      const interval = getRoundingInterval(questionText);
      state.lastStatusMsg =
        `Trục số: khoảng số làm tròn thành ${interval.roundedValue} là ${interval.minimum}–${interval.maximum}; đã chọn phương án ${String.fromCharCode(65 + intervalChoiceIndex)}.`;
      updateUI();
      return true;
    }

    const geometry = collectGeometryDragData(root);
    const trapezoidArea = deriveTrapezoidAreaAnswer(
      questionText,
      inputEls.length,
      choiceEls.length,
      geometry,
      root
    );
    if (trapezoidArea) {
      setReactInputValue(inputEls[0], trapezoidArea.area);
      state.lastStatusMsg =
        `Hình thang: (${trapezoidArea.upperBase} + ${trapezoidArea.lowerBase}) × ${trapezoidArea.height} ÷ 2 = ${trapezoidArea.area}; đã điền đáp án.`;
      updateUI();
      return true;
    }

    const perpendicularDrag = derivePerpendicularDragMoves(questionText, geometry);
    if (perpendicularDrag?.moves.length > 0) {
      state.lastStatusMsg = "Đang nối hai điểm đen bằng đường xanh vuông góc với đường đứt...";
      updateUI();
      const moved = await executeGeometryDragMoves({
        type: "geometry_drag",
        drag_moves: perpendicularDrag.moves
      });
      state.lastStatusMsg = moved
        ? "Đã đặt đường xanh vuông góc qua hai điểm đen."
        : "Đã nhận diện được cặp điểm vuông góc nhưng chưa thể kéo đường xanh.";
      updateUI();
      return moved;
    }

    const numberLineRounding = deriveNumberLineRoundingAnswers(
      questionText,
      root,
      geometry
    );
    const numberLineTarget = deriveNumberLineTargetDragMoves(
      questionText,
      root,
      geometry
    );
    let numberLineTargetMoved = false;
    let numberLineTargetFailed =
      numberLineTarget.isNumberLine && numberLineTarget.moves.length === 0;
    if (numberLineTarget.moves.length > 0) {
      const move = numberLineTarget.moves[0];
      const alreadyAtTarget =
        Math.hypot(move.to.x - move.from.x, move.to.y - move.from.y) <= 5;
      if (alreadyAtTarget) {
        numberLineTargetMoved = true;
      } else {
        state.lastStatusMsg = `Đang kéo điểm xanh tới số ${numberLineTarget.targetValue} trên trục số...`;
        updateUI();
        numberLineTargetMoved = await executeGeometryDragMoves({
          type: "geometry_drag",
          drag_moves: numberLineTarget.moves
        });
        numberLineTargetFailed = !numberLineTargetMoved;
        if (numberLineTargetMoved) {
          inputEls = inspectInteractiveFields(getQuestionRoot()).inputEls;
        }
      }
    }

    if (numberLineRounding) {
      if (inputEls.length !== numberLineRounding.answers.length) {
        state.lastStatusMsg =
          `Đọc được A ≈ ${numberLineRounding.value.toFixed(1)} với ${numberLineRounding.answers.length} kết quả làm tròn nhưng tìm thấy ${inputEls.length} ô trả lời.`;
        updateUI();
        return false;
      }
      numberLineRounding.answers.forEach((answer, index) => {
        setReactInputValue(inputEls[index], answer);
      });
      state.lastStatusMsg = numberLineTargetFailed
        ? `Đã điền kết quả làm tròn ${numberLineRounding.answers.join(", ")} nhưng chưa kéo được điểm xanh tới số ${numberLineTarget.targetValue}.`
        : numberLineTargetMoved
          ? `Điểm xanh đã ở số ${numberLineTarget.targetValue}; đã điền kết quả làm tròn ${numberLineRounding.answers.join(", ")}.`
          : `Đọc được giá trị ${numberLineRounding.value.toFixed(1)}; đã điền các kết quả làm tròn: ${numberLineRounding.answers.join(", ")}.`;
      updateUI();
      return !numberLineTargetFailed;
    }

    if (numberLineTargetFailed) {
      state.lastStatusMsg =
        `Đã nhận diện yêu cầu tới số ${numberLineTarget.targetValue} nhưng chưa kéo được điểm xanh tới vị trí đó.`;
      updateUI();
      return false;
    }

    if (numberLineTargetMoved && inputEls.length > 0) {
      state.lastStatusMsg =
        `Đã di chuyển điểm tới số ${numberLineTarget.targetValue} nhưng chưa nhận diện được yêu cầu làm tròn để điền ô.`;
      updateUI();
      return false;
    }
    if (numberLineTargetMoved) return true;
    if (numberLineTarget.isNumberLine) {
      state.lastStatusMsg =
        `Đã nhận diện yêu cầu di chuyển điểm tới số ${numberLineTarget.targetValue} nhưng chưa xác định được trục hoặc điểm xanh.`;
      updateUI();
      return false;
    }

    const roundedExtremum = getRoundedNumberExtremum(questionText);

    if (roundedExtremum) {
      const numberLine = deriveNumberLineDragMoves(questionText, geometry, root);
      if (numberLine.isNumberLine && numberLine.moves.length > 0) {
        const move = numberLine.moves[0];
        const alreadyAtTarget =
          Math.hypot(move.to.x - move.from.x, move.to.y - move.from.y) <= 5;
        let moved = alreadyAtTarget;
        if (!alreadyAtTarget) {
          state.lastStatusMsg = `Đang kéo điểm tới số ${numberLine.extremum.value}...`;
          updateUI();
          moved = await executeGeometryDragMoves({
            type: "geometry_drag",
            drag_moves: numberLine.moves
          });
        }
        if (moved) {
          state.lastStatusMsg =
            `Đã xác định số ${numberLine.extremum.value} là số ${numberLine.extremum.direction === "largest" ? "lớn nhất" : "nhỏ nhất"} làm tròn thành ${numberLine.extremum.roundedValue}.`;
        } else if (!state.lastStatusMsg.startsWith("Không thể kéo bằng chuột thật:")) {
          state.lastStatusMsg = `Đã tính được số ${numberLine.extremum.value} nhưng chưa kéo được điểm trên trục số.`;
        }
        updateUI();
        return moved;
      }
      if (numberLine.isNumberLine) {
        state.lastStatusMsg =
          `Đã tính số ${roundedExtremum.value} nhưng chưa tìm được chấm xanh hoặc nhãn đích trên trục số.`;
        updateUI();
        return false;
      }
    }

    const apiKeys = parseApiKeys(state.quizPeekApiKeysText);

    if (apiKeys.length === 0) {
      state.lastStatusMsg =
        "Chưa nhập Google AI Studio API key. QuizPeek đã dừng để tránh trả lời sai.";
      updateUI();
      return false;
    }

    if (apiKeys.length > 0) {
      let plan = null;
      let solverError = "";
      let selectionError = "";
      try {
        state.lastStatusMsg = retryNote
          ? "QuizPeek đang phân tích lại câu hỏi..."
          : "QuizPeek đang phân tích câu hỏi...";
        updateUI();
        plan = await askQuizPeekForAnswer(retryNote);

        if (plan) {
          const dragData = collectDragDropData(root);
          const placeValueMoves = derivePlaceValueDragMoves(
            getQuestionTextWithDiagramLabels(root),
            dragData
          );
          if (
            placeValueMoves.length > 0 &&
            (!Array.isArray(plan.drag_moves) || plan.drag_moves.length < placeValueMoves.length)
          ) {
            state.lastStatusMsg = "QuizPeek đang kiểm tra điều kiện và xếp các thẻ...";
            updateUI();
            const placedByRules = await executeGeometryDragMoves({
              type: "drag_drop",
              drag_moves: placeValueMoves
            });
            if (placedByRules) return true;
          }

          if (Array.isArray(plan.drag_moves) && plan.drag_moves.length > 0) {
            const geometryAnswered = await executeGeometryDragMoves(plan);
            if (geometryAnswered) return true;
          }

          if (dropdownEls.length > 0) {
            const dropdownAnswered = await setDropdownAnswers(dropdownEls, plan);
            if (dropdownAnswered) return true;
          }

          const selectionCandidates = [
            plan.selected_indices,
            plan.selected_option_labels,
            plan.selected_labels,
            plan.selected_options
          ].filter((selection) =>
            Array.isArray(selection) ? selection.length > 0 : selection !== undefined && selection !== null
          );
          const questionText = getQuestionTextWithDiagramLabels(root);
          const requestedChoiceCount = getRequestedChoiceCount(questionText);
          const isMultipleChoice = plan.type === "multiple_choice" || requestedChoiceCount > 1;

          if (isMultipleChoice && selectionCandidates.length === 0) {
            selectionError = "QuizPeek chưa nhận được danh sách đáp án cần chọn.";
          } else if (selectionCandidates.length > 0 && choiceEls.length === 0) {
            selectionError = "Không nhận diện được các lựa chọn trắc nghiệm trên trang.";
          } else if (selectionCandidates.length > 0 && choiceEls.length > 0) {
            for (const selection of selectionCandidates) {
              const selectedIndices = normalizeSelectedOptionIndices(selection, choiceEls.length);
              const requiredChoiceCount =
                requestedChoiceCount || (isMultipleChoice ? 2 : 1);
              if (selectedIndices.length !== requiredChoiceCount) {
                selectionError =
                  `QuizPeek xác định ${selectedIndices.length}/${requiredChoiceCount} đáp án; ` +
                  "không chọn thiếu hoặc chọn dư.";
                continue;
              }

              for (const index of selectedIndices) {
                const currentChoiceEls = inspectInteractiveFields(root).choiceEls;
                const choiceEl = currentChoiceEls[index];
                if (!choiceEl) {
                  selectionError = "Danh sách đáp án đã thay đổi khi đang chọn; vui lòng thử lại.";
                  break;
                }
                if (!isChoiceSelected(choiceEl)) {
                  const target =
                    choiceEl.matches('input[type="radio"], input[type="checkbox"]')
                      ? choiceEl
                      : choiceEl.querySelector('input[type="radio"], input[type="checkbox"]') ||
                        choiceEl;
                  target.click();
                  await sleep(250);
                }
              }
              if (!selectionError) return true;
            }
          }

          if (inputEls.length > 0) {
            const isAreaInput =
              choiceEls.length === 0 &&
              /dien tich|area/.test(normalizeDropdownText(questionText));
            const trapezoidAreaCue = hasTrapezoidAreaCue(questionText, geometry);
            const exactAreaValue = deriveExactAreaCalculationValue(
              plan.calculation,
              questionText,
              inputEls.length,
              choiceEls.length,
              trapezoidAreaCue
            );
            if (isAreaInput && exactAreaValue === null) {
              selectionError =
                trapezoidAreaCue
                  ? "Chưa xác minh được công thức hình thang (a + b) × h ÷ 2; không điền công thức khác."
                  : "Chưa xác minh được phép tính diện tích đầy đủ; không điền đáp án có thể đã bị làm tròn.";
            }
            const inputValues = isAreaInput
              ? exactAreaValue === null
                ? []
                : [exactAreaValue]
              : getInputAnswerValues(plan, inputEls.length);
            if (inputValues.length > 0) {
              inputEls.forEach((inp, index) => {
                const answerValue = String(inputValues[index]);
                const inputValue =
                  inp.tagName === "INPUT" && inp.type === "number"
                    ? answerValue.replace(",", ".")
                    : answerValue;
                setReactInputValue(inp, inputValue);
              });
              if (exactAreaValue !== null) {
                state.lastStatusMsg =
                  `Đã kiểm tra phép tính diện tích, giữ nguyên kết quả chính xác ${exactAreaValue}.`;
                updateUI();
              }
              return true;
            }
          }
        }
      } catch (err) {
        solverError = err.message;
        state.lastStatusMsg = `⚠️ ${err.message} (dự phòng)...`;
        updateUI();
      }

      const dragData = collectDragDropData(root);
      let fallbackMoves = derivePlaceValueDragMoves(
        getQuestionTextWithDiagramLabels(root),
        dragData
      );
      if (fallbackMoves.length === 0) {
        fallbackMoves = createDragMovesFromAnswer(plan, dragData);
      }
      if (fallbackMoves.length > 0) {
        state.lastStatusMsg = "QuizPeek đang ghép đáp án với thẻ và ô trống...";
        updateUI();
        const placedFromAnswer = await executeGeometryDragMoves({
          type: "drag_drop",
          drag_moves: fallbackMoves
        });
        if (placedFromAnswer) return true;
      }

      const questionText = normalizeDropdownText(getQuestionTextWithDiagramLabels(root));
      if (/keo|tha|tam the|card|tile/.test(questionText)) {
        state.lastStatusMsg =
          `Chưa thực hiện kéo-thả (QuizPeek: ${plan?.type || "không rõ"}; nhận dạng ${dragData?.items?.length || 0} thẻ, ${dragData?.zones?.length || 0} vùng).` +
          (solverError ? ` ${solverError}` : "");
      } else {
        state.lastStatusMsg = solverError
          ? `QuizPeek không tạo được đáp án: ${solverError}`
          : selectionError ||
            `QuizPeek trả về type=${plan?.type || "không rõ"} nhưng chưa có thao tác phù hợp.`;
      }
      updateUI();
      return false;
    }

    if (choiceEls.length > 0) {
      const idx = retryNote ? (retryAttemptInQuestion++) % choiceEls.length : 0;
      choiceEls[idx].click();
      return true;
    }

    if (inputEls.length > 0) {
      inputEls.forEach((inp) => setReactInputValue(inp, "1"));
      return true;
    }

    return false;
  }

  async function clickReviewAssignButton(button, immediate = false) {
    if (!button) return;
    button.clicked = true;
    state.lastStatusMsg = immediate
      ? "Đáp án chưa chính xác -> bấm ngay 'Xem lại và giao bài' (3.png)..."
      : "Không thấy nút Kiểm tra/Tiếp theo -> bấm 'Xem lại và giao bài' (3.png)...";
    updateUI();
    try {
      await sendTrustedClick(button.el);
    } catch (error) {
      state.lastStatusMsg = `Không thể bấm 'Xem lại và giao bài': ${error.message}`;
      updateUI();
      return;
    }
    await sleep(1300);

    const afterReviewNext = scanActionButtons(["NEXT_ARROW"]);
    if (hasExistingAnswerSelected(getQuestionRoot()) && afterReviewNext.length > 0) {
      const nextBtn = afterReviewNext[0];
      nextBtn.clicked = true;
      state.lastStatusMsg = "Đã có câu trả lời sẵn -> bấm 'Tiếp theo' (2.png)...";
      updateUI();
      try {
        await sendTrustedClick(nextBtn.el);
      } catch (error) {
        state.lastStatusMsg = `Không thể bấm 'Tiếp theo': ${error.message}`;
        updateUI();
        return;
      }
      await sleep(1300);
      questionTurnIndex += 1;
      resetQuestionCycleState();
      solvedQuestionFingerprint = getQuestionFingerprint();
    } else {
      currentQuestionAnswered = false;
      seenIconButtons.clear();
    }
  }

  // --- 5. LUỒNG XỬ LÝ CHÍNH ---
  async function runLoop() {
    if (!state.isRunning || isBusy) return;
    isBusy = true;

    try {
      const currentUrl = window.location.href;
      const acc = state.accounts[state.currentIndex];

      if (!acc) {
        state.isRunning = false;
        state.step = "COMPLETED";
        state.lastStatusMsg = "✅ Đã hoàn thành tất cả học sinh!";
        await saveState();
        updateUI();
        return;
      }

      if (resumeOnStartup) {
        resumeOnStartup = false;
        if (state.step === "SOLVE" || state.step === "FINISH") {
          if (!(await checkAuthFromBackground())) {
            state.step = "LOGOUT";
            state.lastStatusMsg = "Đang đăng nhập lại đúng tài khoản đang làm dở...";
            await saveState();
            updateUI();
            return;
          }

          if (!state.resumeUrl) {
            state.step = "NAVIGATE";
            await saveState();
            return;
          }

          if (new URL(currentUrl).href !== new URL(state.resumeUrl).href) {
            state.lastStatusMsg = "Đang quay lại bài tập của tài khoản đang làm dở...";
            await saveState();
            updateUI();
            window.location.replace(state.resumeUrl);
            return;
          }
        }
      }

      if (
        (state.step === "SOLVE" || state.step === "FINISH") &&
        state.resumeUrl !== normalizeKhanAcademyUrl(currentUrl)
      ) {
        state.resumeUrl = normalizeKhanAcademyUrl(currentUrl);
        await saveState();
      }

      if (state.step === "LOGOUT") {
        state.lastStatusMsg = "Đang xóa phiên đăng nhập cũ...";
        updateUI();

        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch (e) {}

        await clearSessionFromBackground();
        await sleep(1000);

        state.loginAttempts = 0;
        state.step = "LOGIN";
        state.lastStatusMsg = "Đang mở trang đăng nhập...";
        await saveState();

        window.location.replace("https://accounts.khanacademy.org/login");
        await sleep(4000);
        return;
      }

      if (state.step === "LOGIN") {
        const loggedIn = await checkAuthFromBackground();
        if (loggedIn) {
          state.step = "NAVIGATE";
          state.loginAttempts = 0;
          state.lastStatusMsg = "Đã xác thực! Đang mở link bài tập đã ghim...";
          await saveState();
          updateUI();
          window.location.replace(state.pinnedUrl);
          await sleep(4000);
          return;
        }

        if (!currentUrl.includes("/login")) {
          window.location.replace("https://accounts.khanacademy.org/login");
          await sleep(4000);
          return;
        }

        const passInput = document.querySelector('input[type="password"]');
        const allTextInputs = Array.from(
          document.querySelectorAll('input[type="text"], input[type="email"]')
        ).filter((el) => el.id !== "ka-pinned-url" && el.offsetParent !== null);
        const userInput = allTextInputs[0];

        if (!userInput || !passInput) {
          state.lastStatusMsg = "Đang đợi trang accounts.khanacademy.org tải form...";
          updateUI();
          await sleep(1500);
          return;
        }

        if (state.loginAttempts >= 3) {
          state.lastStatusMsg = `⚠️ Bỏ qua ${acc.user} (đăng nhập thất bại 3 lần)`;
          state.currentIndex += 1;
          state.step = "LOGOUT";
          await saveState();
          return;
        }

        state.loginAttempts += 1;
        state.lastStatusMsg = `Đang điền tài khoản (lần ${state.loginAttempts}/3)...`;
        await saveState();
        updateUI();

        setReactInputValue(userInput, acc.user);
        await sleep(500);
        setReactInputValue(passInput, acc.pass);
        await sleep(700);

        const submitBtn =
          document.querySelector('button[data-testid="log-in-submit-button"]') ||
          document.querySelector('form button[type="submit"]') ||
          findButtonByText(["đăng nhập", "log in"]);

        if (submitBtn) {
          submitBtn.click();
          state.lastStatusMsg = "Đã bấm Đăng nhập, đang chờ cấp phiên...";
          updateUI();

          for (let i = 0; i < 10; i++) {
            await sleep(1000);
            const ok = await checkAuthFromBackground();
            if (ok) {
              state.step = "NAVIGATE";
              state.loginAttempts = 0;
              state.lastStatusMsg = "Đăng nhập thành công! Đang vào bài ghim...";
              await saveState();
              updateUI();
              window.location.replace(state.pinnedUrl);
              await sleep(4000);
              return;
            }
          }
        }
        return;
      }

      if (state.step === "NAVIGATE") {
        const loggedIn = await checkAuthFromBackground();
        if (!loggedIn) {
          state.step = "LOGIN";
          await saveState();
          return;
        }

        const pinnedObj = new URL(state.pinnedUrl);
        if (
          window.location.hostname !== pinnedObj.hostname ||
          !window.location.pathname.includes(pinnedObj.pathname)
        ) {
          state.lastStatusMsg = "Đang điều hướng tới đường dẫn đã ghim...";
          updateUI();
          window.location.replace(state.pinnedUrl);
          await sleep(4000);
          return;
        }

        state.lastStatusMsg = "Đang tải nội dung bài tập...";
        updateUI();
        await sleep(3000);

        const startExerciseBtn = findButtonByText([
          "bắt đầu",
          "let's go",
          "start",
          "luyện tập lại",
          "try again",
          "tiếp tục luyện tập"
        ]);
        if (startExerciseBtn) {
          startExerciseBtn.click();
          await sleep(2000);
        }

        state.step = "SOLVE";
        questionTurnIndex = 0;
        solvedQuestionFingerprint = "";
        resetQuestionCycleState();
        state.lastStatusMsg = "Đang làm bài tập...";
        await saveState();
        return;
      }

      if (state.step === "SOLVE") {
        const finishBtn = findButtonByText([
          "hoàn thành",
          "xem tóm tắt",
          "show summary",
          "done",
          "finish"
        ]);
        if (finishBtn) {
          finishBtn.click();
          state.step = "FINISH";
          state.lastStatusMsg = "Đã bấm Hoàn thành bài tập!";
          await saveState();
          return;
        }

        const now = Date.now();
        if (now - lastSolveScanAt < 1000) {
          return;
        }
        lastSolveScanAt = now;

        const immediateNextBtns = scanActionButtons(["NEXT_ARROW"]);
        const immediateReviewBtns = scanActionButtons(["REVIEW_ASSIGN"]);

        // Trạng thái 4.png: cả Xem lại/giao bài và Tiếp theo cùng xuất hiện.
        // Ưu tiên nút 2.png để sang câu hỏi kế tiếp.
        if (immediateNextBtns.length > 0 && immediateReviewBtns.length > 0) {
          const nextBtn = immediateNextBtns[0];
          nextBtn.clicked = true;
          state.lastStatusMsg = "Nhận thấy nút ghép 4.png -> bấm Tiếp theo (2.png)...";
          updateUI();
          nextBtn.el.click();
          await sleep(1300);
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          return;
        }

        // Trạng thái 3.png: đáp án sai, chỉ còn Xem lại/giao bài.
        if (immediateReviewBtns.length > 0) {
          await clickReviewAssignButton(immediateReviewBtns[0], true);
          return;
        }

        // Trạng thái 2.png: đã biết đáp án hoặc đã kiểm tra xong.
        const directNextBtn = findNextButtonDirect();
        if (immediateNextBtns.length > 0 || directNextBtn) {
          const nextEl = immediateNextBtns[0]?.el || directNextBtn;
          if (immediateNextBtns[0]) immediateNextBtns[0].clicked = true;
          nextEl.click();
          currentQuestionAnswered = true;
          state.lastStatusMsg = "Thấy nút Tiếp theo (2.png) -> sang câu hỏi kế tiếp...";
          updateUI();
          await sleep(1300);
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          return;
        }

        if (!state.questionStartTime) {
          state.questionStartTime = Date.now();
          await saveState();
        }

        const elapsed = Math.floor((Date.now() - state.questionStartTime) / 1000);
        if (elapsed < state.waitSeconds) {
          state.lastStatusMsg = "Đang chờ đủ thời gian câu hỏi...";
          return;
        }

        const root = getQuestionRoot();
        const checkBtns = scanActionButtons(["CHECK_RESULT"]);
        const nextBtns = scanActionButtons(["NEXT_ARROW"]);
        const reviewBtns = scanActionButtons(["REVIEW_ASSIGN"]);

        // Trạng thái 4.png: cả Tiếp theo và Xem lại cùng xuất hiện -> ưu tiên Tiếp theo.
        if (nextBtns.length > 0 && reviewBtns.length > 0) {
          const btn = nextBtns[0];
          btn.clicked = true;
          currentQuestionAnswered = true;
          state.lastStatusMsg = "Nhận thấy nút ghép 4.png -> bấm Tiếp theo (2.png)...";
          updateUI();
          btn.el.click();
          await sleep(1300);
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          return;
        }

        // Trạng thái 3.png: chỉ có Xem lại/giao bài.
        if (reviewBtns.length > 0) {
          await clickReviewAssignButton(reviewBtns[0], true);
          return;
        }

        if (nextBtns.length > 0 && hasExistingAnswerSelected(root)) {
          const btn = nextBtns[0];
          btn.clicked = true;
          currentQuestionAnswered = true;
          state.lastStatusMsg = "Câu hỏi đã có đáp án sẵn -> bấm Tiếp theo (2.png)...";
          updateUI();
          btn.el.click();
          await sleep(1300);
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          return;
        }

        // Trường hợp 1: Đã trả lời câu hỏi xong -> bấm Kiểm tra kết quả (1.png), sau đó bấm Tiếp theo (2.png)
        if (!currentQuestionAnswered) {
          // Nếu hệ thống Khan Academy đã có câu trả lời sẵn rồi thì bấm luôn Tiếp theo (2.png)
          if (hasExistingAnswerSelected(root) && nextBtns.length > 0) {
            const btn = nextBtns[0];
            btn.clicked = true;
            currentQuestionAnswered = true;
            state.lastStatusMsg = "Câu hỏi đã có đáp án sẵn -> Bấm Tiếp theo (2.png)...";
            updateUI();
            btn.el.click();
            await sleep(1300);
            questionTurnIndex += 1;
            resetQuestionCycleState();
            solvedQuestionFingerprint = getQuestionFingerprint();
            return;
          }

          const answered = await autoAnswerCurrentQuestion("");
          if (!answered) {
            currentQuestionAnswered = false;
            noIconWaitTicks = 0;
            const retrySeconds = Math.min(30, Math.max(5, state.waitSeconds || 30));
            state.questionStartTime =
              Date.now() - Math.max(0, (state.waitSeconds || retrySeconds) - retrySeconds) * 1000;
            await saveState();
            updateUI();
            return;
          }
          currentQuestionAnswered = true;
          solvedQuestionFingerprint = getQuestionFingerprint();
          noIconWaitTicks = 0;
          await sleep(700);
        }

        // Sau khi trả lời: nếu có cả 2 biểu tượng như 5.png (hoặc có nút Tiếp theo 2.png) -> ưu tiên bấm nút mũi tên Tiếp theo (2.png)
        // Trừ khi nút Kiểm tra kết quả (1.png) đang sẵn sàng và chưa bấm
        const freshCheckBtns = scanActionButtons(["CHECK_RESULT"]);
        const freshNextBtns = scanActionButtons(["NEXT_ARROW"]);
        const freshReviewBtns = scanActionButtons(["REVIEW_ASSIGN"]);

        if (freshNextBtns.length > 0 && freshReviewBtns.length > 0) {
          const nextBtn = freshNextBtns[0];
          nextBtn.clicked = true;
          state.lastStatusMsg = "Nhận thấy nút ghép 4.png -> bấm Tiếp theo (2.png)...";
          updateUI();
          nextBtn.el.click();
          await sleep(1300);
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          return;
        }

        if (freshReviewBtns.length > 0) {
          await clickReviewAssignButton(freshReviewBtns[0], true);
          return;
        }

        if (freshCheckBtns.length > 0 && freshNextBtns.length === 0) {
          const btn = freshCheckBtns[0];
          btn.clicked = true;
          state.lastStatusMsg = "Bấm 'Kiểm tra kết quả' (1.png)...";
          updateUI();
          btn.el.click();
          for (let attempt = 0; attempt < 20; attempt += 1) {
            await sleep(100);
            const afterCheckNext = scanActionButtons(["NEXT_ARROW"]);
            if (afterCheckNext.length > 0) {
              const nextBtn = afterCheckNext[0];
              nextBtn.clicked = true;
              state.lastStatusMsg = "Đã kiểm tra -> bấm mũi tên Tiếp theo (2.png)...";
              updateUI();
              nextBtn.el.click();
              await sleep(1300);
              questionTurnIndex += 1;
              resetQuestionCycleState();
              solvedQuestionFingerprint = getQuestionFingerprint();
              break;
            }

            const afterCheckReview = scanActionButtons(["REVIEW_ASSIGN"]);
            if (afterCheckReview.length > 0) {
              await clickReviewAssignButton(afterCheckReview[0], true);
              break;
            }
          }
          return;
        }

        if (freshNextBtns.length > 0) {
          const btn = freshNextBtns[0];
          btn.clicked = true;
          state.lastStatusMsg = "Bấm mũi tên 'Tiếp theo' (2.png)...";
          updateUI();
          btn.el.click();
          await sleep(1300);
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          return;
        }

        // Trường hợp 3: Không còn nút nào -> chuyển sang vòng câu hỏi mới
        noIconWaitTicks += 1;
        if (noIconWaitTicks >= 6) {
          questionTurnIndex += 1;
          resetQuestionCycleState();
          solvedQuestionFingerprint = getQuestionFingerprint();
          state.lastStatusMsg = "Đã chuyển sang câu hỏi mới!";
          await saveState();
          updateUI();
        } else {
          state.lastStatusMsg = `Đang chờ câu hỏi/nút mới (${noIconWaitTicks}/6)...`;
          updateUI();
        }
        return;
      }

      if (state.step === "FINISH") {
        state.lastStatusMsg = "Đang lưu kết quả & chuẩn bị học sinh tiếp theo...";
        updateUI();
        await sleep(3000);

        state.accounts[state.currentIndex].status = "DONE";
        state.currentIndex += 1;
        state.resumeUrl = "";
        state.questionStartTime = null;
        state.loginAttempts = 0;
        questionTurnIndex = 0;
        solvedQuestionFingerprint = "";
        currentQuestionAnswered = false;
        retryAttemptInQuestion = 0;
        noIconWaitTicks = 0;
        seenIconButtons.clear();

        if (state.currentIndex < state.accounts.length) {
          state.step = "LOGOUT";
        } else {
          state.isRunning = false;
          state.step = "COMPLETED";
          state.lastStatusMsg = "✅ Đã hoàn thành tất cả học sinh!";
        }
        await saveState();
        updateUI();
      }
    } catch (error) {
      state.isRunning = false;
      state.lastStatusMsg = `Lỗi ở bước ${state.step}: ${error?.message || String(error)}`;
      try {
        await saveState();
      } catch (saveError) {
        state.lastStatusMsg += ` (không lưu được trạng thái: ${saveError.message})`;
      }
      updateUI();
    } finally {
      isBusy = false;
    }
  }

  // --- 6. SỰ KIỆN NÚT BẤM ---
  document.getElementById("ka-move-left").addEventListener("click", async () => {
    const pos = { left: 16, top: 80 };
    state.panelPos = pos;
    applyPanelPosition(pos);
    await saveState();
  });

  document.getElementById("ka-quizpeek-keys").addEventListener("input", (e) => {
    state.quizPeekApiKeysText = e.target.value;
    state.quizPeekActiveKeyIndex = 0;
    scheduleDraftSave();
  });

  document.getElementById("ka-pinned-url").addEventListener("input", (e) => {
    state.pinnedUrl = e.target.value;
    scheduleDraftSave();
  });

  document.getElementById("ka-accounts-input").addEventListener("input", (e) => {
    state.accountsInputText = e.target.value;
    scheduleDraftSave();
  });

  document.getElementById("ka-wait-sec").addEventListener("input", (e) => {
    const waitSeconds = Number.parseInt(e.target.value, 10);
    if (Number.isInteger(waitSeconds) && waitSeconds > 0) {
      state.waitSeconds = waitSeconds;
      scheduleDraftSave();
    }
  });

  document.getElementById("ka-start-idx").addEventListener("input", (e) => {
    const startIndex = Number.parseInt(e.target.value, 10);
    if (Number.isInteger(startIndex) && startIndex > 0) {
      state.startIndex = startIndex;
      scheduleDraftSave();
    }
  });

  document.getElementById("ka-test-quizpeek").addEventListener("click", async () => {
    const apiKeys = parseApiKeys(document.getElementById("ka-quizpeek-keys").value);
    if (apiKeys.length === 0) {
      alert("Vui lòng nhập ít nhất một Google AI Studio API key trước khi kiểm tra!");
      return;
    }

    const testButton = document.getElementById("ka-test-quizpeek");
    testButton.disabled = true;
    testButton.textContent = "Đang kiểm tra...";
    state.lastStatusMsg = "Đang kiểm tra kết nối Google AI Studio...";
    updateUI();

    try {
      const response = await sendMsg({ action: "QUIZPEEK_TEST_CONNECTION", apiKeys });
      if (response?.success) {
        state.quizPeekActiveKeyIndex = response.activeKeyIndex || 0;
        state.lastStatusMsg =
          `✅ API key #${(response.activeKeyIndex || 0) + 1} hợp lệ; Google AI Studio đã phản hồi.`;
      } else {
        state.lastStatusMsg = `❌ ${response?.error || "Không thể kiểm tra kết nối AI."}`;
      }
      await saveState();
      updateUI();
    } catch (error) {
      state.lastStatusMsg = `❌ Không thể kiểm tra API Key: ${error.message}`;
      updateUI();
    } finally {
      testButton.disabled = false;
      testButton.textContent = "Kiểm tra kết nối AI";
    }
  });

  document.getElementById("ka-pin-current").addEventListener("click", () => {
    const url = normalizeKhanAcademyUrl(window.location.href);
    document.getElementById("ka-pinned-url").value = url;
    state.pinnedUrl = url;
    state.lastStatusMsg = "Đã ghim đường dẫn bài tập!";
    saveState();
    updateUI();
  });

  document.getElementById("ka-toggle-min").addEventListener("click", () => {
    const body = document.getElementById("ka-panel-body");
    const isCollapsed = body.style.display !== "none";
    body.style.display = isCollapsed ? "none" : "block";
    if (isDesktopApp) {
      document.body.classList.toggle("ka-clickmate-collapsed", isCollapsed);
      const toggleButton = document.getElementById("ka-toggle-min");
      toggleButton.textContent = isCollapsed ? "›" : "—";
      toggleButton.title = isCollapsed ? "Mở thanh ClickMate" : "Thu gọn thanh ClickMate";
    }
  });

  document.getElementById("ka-btn-start").addEventListener("click", async () => {
    const quizPeekApiKeysText = document.getElementById("ka-quizpeek-keys").value;
    const rawAccs = document.getElementById("ka-accounts-input").value.trim();
    const pinnedUrl = normalizeKhanAcademyUrl(
      document.getElementById("ka-pinned-url").value.trim()
    );
    const waitSeconds = parseInt(document.getElementById("ka-wait-sec").value, 10) || 5;
    const startIdx = Math.max(
      0,
      (parseInt(document.getElementById("ka-start-idx").value, 10) || 1) - 1
    );

    if (parseApiKeys(quizPeekApiKeysText).length === 0) {
      alert("Vui lòng nhập ít nhất một Google AI Studio API key trước khi bắt đầu!");
      return;
    }

    if (!pinnedUrl) {
      alert("Vui lòng nhập hoặc bấm 'Ghim' đường dẫn bài tập trước!");
      return;
    }
    document.getElementById("ka-pinned-url").value = pinnedUrl;
    if (!rawAccs) {
      alert("Vui lòng nhập danh sách tài khoản học sinh (định dạng: taikhoan|matkhau)!");
      return;
    }

    const parsedAccounts = rawAccs
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.includes("|"))
      .map((line) => {
        const [user, pass] = line.split("|");
        return { user: user.trim(), pass: pass.trim(), status: "PENDING" };
      });

    questionTurnIndex = 0;
    solvedQuestionFingerprint = "";
    currentQuestionAnswered = false;
    retryAttemptInQuestion = 0;
    noIconWaitTicks = 0;
    seenIconButtons.clear();

    state = {
      ...state,
      isRunning: true,
      step: "LOGOUT",
      accounts: parsedAccounts,
      accountsInputText: rawAccs,
      currentIndex: startIdx,
      startIndex: startIdx + 1,
      resumeUrl: pinnedUrl,
      pinnedUrl,
      waitSeconds,
      questionStartTime: null,
      loginAttempts: 0,
      quizPeekApiKeysText,
      quizPeekActiveKeyIndex: 0,
      lastStatusMsg: "Khởi động quy trình..."
    };

    await saveState();
    updateUI();
    runLoop();
  });

  document.getElementById("ka-btn-stop").addEventListener("click", async () => {
    state.isRunning = false;
    state.step = "IDLE";
    state.lastStatusMsg = "Đã dừng thủ công";
    if (state.accounts[state.currentIndex]) {
      document.getElementById("ka-start-idx").value = String(state.currentIndex + 1);
      state.startIndex = state.currentIndex + 1;
    }
    await saveState();
    updateUI();
  });

  document.getElementById("ka-btn-reset").addEventListener("click", async () => {
    if (state.isRunning) {
      alert("Vui lòng bấm 'Dừng lại' trước khi đặt lại vị trí tài khoản.");
      return;
    }

    state.currentIndex = 0;
    state.step = "IDLE";
    state.questionStartTime = null;
    state.loginAttempts = 0;
    state.resumeUrl = "";
    state.accounts = state.accounts.map((account) => ({ ...account, status: "PENDING" }));
    document.getElementById("ka-start-idx").value = "1";
    state.startIndex = 1;
    state.lastStatusMsg = "Đã đặt lại vị trí về tài khoản số 1";
    await saveState();
    updateUI();
  });

  // --- 7. KHÔI PHỤC TRẠNG THÁI ---
  function restoreState(res) {
    if (res.kaClickMateState) {
      const savedState = res.kaClickMateState;
      state = {
        ...state,
        ...savedState,
        quizPeekApiKeysText:
          typeof savedState.quizPeekApiKeysText === "string"
            ? savedState.quizPeekApiKeysText
            : savedState.geminiApiKeysText || "",
        quizPeekActiveKeyIndex:
          Number.isInteger(savedState.quizPeekActiveKeyIndex)
            ? savedState.quizPeekActiveKeyIndex
            : savedState.geminiActiveKeyIndex || 0
      };
      delete state.geminiApiKeysText;
      delete state.geminiActiveKeyIndex;
      delete state.geminiModel;
      if (state.waitSeconds === 90) state.waitSeconds = 5;
      if (!Number.isInteger(state.startIndex) || state.startIndex < 1) {
        state.startIndex = state.currentIndex + 1;
      }
      resumeOnStartup =
        state.isRunning && (state.step === "SOLVE" || state.step === "FINISH");
      if (!state.isRunning && state.accounts[state.currentIndex]) {
        state.startIndex = state.currentIndex + 1;
        document.getElementById("ka-start-idx").value = String(state.currentIndex + 1);
      }
      if (state.panelPos && !isDesktopApp) {
        applyPanelPosition(state.panelPos);
      }
    }
    updateUI();
    panel.dataset.sidebarReady = "true";
    if (desktopBridge?.notifyPageReady) desktopBridge.notifyPageReady();
  }

  if (desktopBridge) {
    desktopBridge
      .storageGet(["kaClickMateState"])
      .then(restoreState)
      .catch((err) => {
        state.lastStatusMsg = `Không thể khôi phục dữ liệu: ${err.message}`;
        updateUI();
        panel.dataset.sidebarReady = "true";
        desktopBridge.notifyPageReady();
      });
  } else {
    chrome.storage.local.get(["kaClickMateState"], restoreState);
  }

  setInterval(() => {
    acceptAllCookiesIfPrompted();
    updateUI();
    if (state.isRunning && !isBusy) {
      runLoop();
    }
  }, 1000);
})();