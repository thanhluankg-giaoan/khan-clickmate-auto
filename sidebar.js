(function () {
  const bridge = window.kaClickMateDesktop;
  const statusBox = document.getElementById("ka-status-display");
  const fieldIds = [
    "ka-quizpeek-keys",
    "ka-pinned-url",
    "ka-accounts-input",
    "ka-wait-sec",
    "ka-start-idx"
  ];
  const dirtyFields = new Set();
  const fieldTimers = new Map();
  let stateRequestInFlight = false;

  function showError(error) {
    statusBox.textContent = `Lỗi thanh ClickMate: ${error?.message || String(error)}`;
  }

  async function send(request) {
    if (!bridge?.sidebarMessage) {
      throw new Error("Kênh điều khiển sidebar chưa sẵn sàng.");
    }
    return bridge.sidebarMessage(request);
  }

  function setCollapsed(collapsed) {
    document.body.classList.toggle("collapsed", collapsed);
    const toggle = document.getElementById("ka-toggle-min");
    toggle.textContent = collapsed ? "›" : "—";
    toggle.title = collapsed ? "Mở thanh ClickMate" : "Thu gọn thanh ClickMate";
    toggle.setAttribute("aria-label", toggle.title);
  }

  function syncFields(fields) {
    for (const id of fieldIds) {
      const field = document.getElementById(id);
      if (field && document.activeElement !== field && !dirtyFields.has(id)) {
        field.value = fields[id] || "";
      }
    }
  }

  function setReadyControls(ready, running) {
    document.getElementById("ka-test-quizpeek").disabled = !ready;
    document.getElementById("ka-pin-current").disabled = !ready;
    document.getElementById("ka-btn-start").disabled = !ready || running;
    document.getElementById("ka-btn-stop").disabled = !ready || !running;
    document.getElementById("ka-btn-reset").disabled = !ready || running;
  }

  async function refreshState() {
    if (stateRequestInFlight) return;
    stateRequestInFlight = true;
    try {
      const state = await send({ type: "get-state" });
      setCollapsed(Boolean(state.collapsed));
      if (!state.ready) {
        setReadyControls(false, false);
        statusBox.textContent = "Đang tải Khan Academy... Thanh ClickMate vẫn hoạt động.";
        return;
      }

      syncFields(state.fields || {});
      const running = Boolean(state.running);
      document.getElementById("ka-btn-start").hidden = running;
      document.getElementById("ka-btn-stop").hidden = !running;
      const testButton = document.getElementById("ka-test-quizpeek");
      testButton.textContent = state.testButtonText || "Kiểm tra kết nối AI";
      testButton.disabled = Boolean(state.testButtonDisabled);
      document.getElementById("ka-pin-current").disabled = false;
      document.getElementById("ka-btn-start").disabled = running;
      document.getElementById("ka-btn-stop").disabled = !running;
      document.getElementById("ka-btn-reset").disabled = running;
      statusBox.textContent = state.status || "Sẵn sàng";
    } catch (error) {
      showError(error);
    } finally {
      stateRequestInFlight = false;
    }
  }

  for (const id of fieldIds) {
    const field = document.getElementById(id);
    field.addEventListener("input", () => {
      dirtyFields.add(id);
      clearTimeout(fieldTimers.get(id));
      fieldTimers.set(id, setTimeout(async () => {
        try {
          await send({ type: "set-field", id, value: field.value });
          dirtyFields.delete(id);
        } catch (error) {
          showError(error);
        }
      }, 120));
    });
  }

  for (const id of [
    "ka-test-quizpeek",
    "ka-pin-current",
    "ka-btn-start",
    "ka-btn-stop",
    "ka-btn-reset"
  ]) {
    document.getElementById(id).addEventListener("click", async () => {
      try {
        const result = await send({ type: "click", id });
        if (!result.success && !result.ready) {
          statusBox.textContent = "Đang tải Khan Academy; thanh ClickMate vẫn được giữ nguyên.";
        }
        await refreshState();
      } catch (error) {
        showError(error);
      }
    });
  }

  document.getElementById("ka-toggle-min").addEventListener("click", async () => {
    try {
      const result = await send({ type: "toggle-collapsed" });
      setCollapsed(Boolean(result.collapsed));
    } catch (error) {
      showError(error);
    }
  });

  refreshState();
  setInterval(refreshState, 500);
})();
