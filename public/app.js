(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const views = {
    login: $("#view-login"),
    today: $("#view-today"),
    episode: $("#view-episode"),
    calendar: $("#view-calendar"),
  };

  const state = {
    currentView: "login",
    todayDate: localDate(),
    todayData: { episodes: [], doses: [] },
    currentMonth: localDate().slice(0, 7),
    monthData: null,
    selectedDate: null,
    selectedDayData: null,
    editingEpisode: null,
    episodeReturnView: "today",
  };

  class AuthenticationError extends Error {}

  let toastTimer;

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function localDate(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function localTime(date = new Date()) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function dateFromString(value) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day, 12);
  }

  function formatDate(value, withYear = false) {
    const options = {
      weekday: "long",
      day: "numeric",
      month: "long",
    };
    if (withYear) options.year = "numeric";
    return new Intl.DateTimeFormat("es-ES", options)
      .format(dateFromString(value))
      .replace(",", "");
  }

  function formatMonth(value) {
    const [year, month] = value.split("-").map(Number);
    const monthName = new Intl.DateTimeFormat("es-ES", { month: "long" }).format(
      new Date(year, month - 1, 1, 12),
    );
    return `${monthName} ${year}`;
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 3200);
  }

  function showView(name) {
    for (const [viewName, element] of Object.entries(views)) {
      element.hidden = viewName !== name;
    }
    state.currentView = name;

    const showNavigation = name === "today" || name === "calendar";
    $("#bottom-nav").hidden = !showNavigation;
    for (const button of $$("#bottom-nav button")) {
      const active = button.dataset.view === name;
      if (active) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function showLogin() {
    showView("login");
    window.setTimeout(() => $("#pin").focus(), 0);
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });

    if (response.status === 401 && path !== "/api/login") {
      showLogin();
      throw new AuthenticationError("La sesión ha caducado");
    }

    const contentType = response.headers.get("Content-Type") || "";
    const data = contentType.includes("application/json") ? await response.json() : null;
    if (!response.ok) {
      throw new Error(data?.error || "No se pudo completar la operación");
    }
    return data;
  }

  function intensityColor(intensity, lightness = 78) {
    const hue = 120 - Number(intensity) * 11.8;
    return `hsl(${hue} 68% ${lightness}%)`;
  }

  function updateIntensityDisplay() {
    const input = $("#episode-intensity");
    const value = Number(input.value);
    const output = $("#intensity-value");
    output.value = String(value);
    output.textContent = String(value);
    output.style.backgroundColor = intensityColor(value, 38);
    input.style.accentColor = intensityColor(value, 38);
  }

  function combinedRecords(data) {
    const records = [
      ...data.episodes.map((record) => ({ type: "episode", record })),
      ...data.doses.map((record) => ({ type: "dose", record })),
    ];
    return records.sort((a, b) => {
      const timeA = a.type === "episode" ? a.record.start_time || "99:99" : a.record.time;
      const timeB = b.type === "episode" ? b.record.start_time || "99:99" : b.record.time;
      return timeA.localeCompare(timeB) || a.record.id - b.record.id;
    });
  }

  function recordMarkup(item) {
    if (item.type === "episode") {
      const episode = item.record;
      const start = episode.start_time || "Sin hora";
      const time = episode.end_time
        ? `${start}–${episode.end_time}`
        : episode.start_time
          ? `${start} · en curso`
          : "Sin hora · en curso";
      const details = [];
      if (episode.symptoms.length) details.push(`Síntomas: ${episode.symptoms.join(", ")}`);
      if (episode.triggers.length) details.push(`Desencadenantes: ${episode.triggers.join(", ")}`);
      return `
        <article class="record-card" data-type="episode" data-id="${episode.id}">
          <div class="record-main">
            <div class="record-title">
              <span class="record-time">${escapeHtml(time)}</span>
              <span>🤕 Intensidad ${episode.intensity}/10</span>
            </div>
            ${details.length ? `<p class="record-detail">${escapeHtml(details.join(" · "))}</p>` : ""}
            ${episode.notes ? `<p class="record-notes">${escapeHtml(episode.notes)}</p>` : ""}
          </div>
          <div class="record-actions">
            <button class="record-action" type="button" data-action="edit" aria-label="Editar episodio">✏️</button>
            <button class="record-action delete" type="button" data-action="delete" aria-label="Borrar episodio">🗑️</button>
          </div>
        </article>
      `;
    }

    const dose = item.record;
    const medication = dose.med === "migtan" ? "Migtan" : "Flunarizina";
    const icon = dose.med === "migtan" ? "💊" : "🌙";
    return `
      <article class="record-card" data-type="dose" data-id="${dose.id}">
        <div class="record-main">
          <div class="record-title">
            <span class="record-time">${escapeHtml(dose.time)}</span>
            <span>${icon} ${medication}</span>
          </div>
          ${dose.notes ? `<p class="record-notes">${escapeHtml(dose.notes)}</p>` : ""}
        </div>
        <div class="record-actions">
          <button class="record-action" type="button" data-action="edit" aria-label="Editar toma de ${medication}">✏️</button>
          <button class="record-action delete" type="button" data-action="delete" aria-label="Borrar toma de ${medication}">🗑️</button>
        </div>
      </article>
    `;
  }

  function renderRecords(container, data, emptyMessage) {
    const records = combinedRecords(data);
    if (!records.length) {
      container.innerHTML = `<p class="empty-state">${escapeHtml(emptyMessage)}</p>`;
      return;
    }
    container.innerHTML = records.map(recordMarkup).join("");
  }

  function renderToday() {
    const data = state.todayData;
    $("#today-heading").textContent = formatDate(state.todayDate);

    const migtan = data.doses.filter((dose) => dose.med === "migtan");
    const migtanWord = migtan.length === 1 ? "toma" : "tomas";
    const times = migtan.length ? ` (${migtan.map((dose) => dose.time).join(", ")})` : "";
    $("#migtan-today-summary").textContent = `Hoy: ${migtan.length} ${migtanWord}${times}`;

    const flunarizina = data.doses.find((dose) => dose.med === "flunarizina");
    const flunarizinaButton = $("#add-flunarizina-button");
    flunarizinaButton.disabled = Boolean(flunarizina);
    flunarizinaButton.classList.toggle("taken", Boolean(flunarizina));
    $("#flunarizina-button-label").textContent = flunarizina
      ? `🌙 Flunarizina ✓ ${flunarizina.time}`
      : "🌙 Tomé Flunarizina";

    const records = combinedRecords(data);
    $("#today-record-count").textContent = String(records.length);
    renderRecords($("#today-records"), data, "Todavía no hay registros para hoy.");

    const openEpisodes = data.episodes
      .filter((episode) => episode.end_time === null)
      .sort((a, b) => (b.start_time || "").localeCompare(a.start_time || ""));
    const openEpisode = openEpisodes[0];
    const banner = $("#open-episode-banner");
    banner.hidden = !openEpisode;
    if (openEpisode) {
      $("#open-episode-time").textContent = openEpisode.start_time
        ? `Empezó a las ${openEpisode.start_time}`
        : `Intensidad ${openEpisode.intensity}/10`;
      $("#finish-episode-button").dataset.id = String(openEpisode.id);
    }
  }

  async function loadToday() {
    state.todayDate = localDate();
    state.todayData = await api(`/api/day?date=${encodeURIComponent(state.todayDate)}`);
    renderToday();
  }

  async function goToday() {
    showView("today");
    try {
      await loadToday();
    } catch (error) {
      handleError(error);
    }
  }

  function renderCalendarGrid() {
    if (!state.monthData) return;
    const [year, month] = state.currentMonth.split("-").map(Number);
    const daysInMonth = state.monthData.summary.days_in_month;
    const mondayFirstOffset = (new Date(year, month - 1, 1, 12).getDay() + 6) % 7;
    const cells = [];
    for (let index = 0; index < mondayFirstOffset; index += 1) {
      cells.push('<div class="calendar-grid-cell empty" aria-hidden="true"></div>');
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = `${state.currentMonth}-${pad(day)}`;
      const dayData = state.monthData.days[date];
      const hasPain = Boolean(dayData?.episode_count);
      const selected = state.selectedDate === date;
      const isToday = date === localDate();
      const icons = [];
      if (dayData?.migtan_count) icons.push(`<span>💊 ${dayData.migtan_count}</span>`);
      if (dayData?.flunarizina) icons.push("<span>🌙</span>");
      const style = hasPain
        ? ` style="background-color: ${intensityColor(dayData.max_intensity)}"`
        : "";
      const labelParts = [formatDate(date, true)];
      if (hasPain) {
        labelParts.push(
          `${dayData.episode_count} ${dayData.episode_count === 1 ? "episodio" : "episodios"}, intensidad máxima ${dayData.max_intensity}`,
        );
      }
      if (dayData?.migtan_count) labelParts.push(`${dayData.migtan_count} tomas de Migtan`);
      if (dayData?.flunarizina) labelParts.push("Flunarizina tomada");

      cells.push(`
        <button
          class="calendar-grid-cell${selected ? " selected" : ""}${isToday ? " today" : ""}"
          type="button"
          role="gridcell"
          data-date="${date}"
          aria-label="${escapeHtml(labelParts.join(". "))}"
          aria-selected="${selected}"
          ${style}
        >
          <span class="day-number">${day}</span>
          <span class="day-icons">${icons.join("")}</span>
        </button>
      `);
    }

    const totalCells = Math.ceil((mondayFirstOffset + daysInMonth) / 7) * 7;
    for (let index = mondayFirstOffset + daysInMonth; index < totalCells; index += 1) {
      cells.push('<div class="calendar-grid-cell empty" aria-hidden="true"></div>');
    }
    $("#calendar-grid").innerHTML = cells.join("");
  }

  function renderMonthSummary() {
    const summary = state.monthData.summary;
    $("#summary-pain-days").textContent = String(summary.days_with_pain);
    $("#summary-migtan").textContent = String(summary.total_migtan);
    $("#summary-flunarizina").textContent =
      `${summary.flunarizina_nights} de ${summary.days_in_month}`;
    $("#overuse-warning").hidden = !summary.migtan_overuse_warning;
  }

  async function loadMonth() {
    state.monthData = await api(`/api/month?m=${encodeURIComponent(state.currentMonth)}`);
    $("#calendar-month-title").textContent = formatMonth(state.currentMonth);
    renderCalendarGrid();
    renderMonthSummary();
  }

  function renderDayDetail() {
    const data = state.selectedDayData;
    if (!data || !state.selectedDate) return;
    $("#calendar-detail").hidden = false;
    $("#day-detail-title").textContent = formatDate(state.selectedDate, true);
    $("#day-record-count").textContent = String(combinedRecords(data).length);
    renderRecords($("#day-records"), data, "No hay registros para este día.");
    $("#day-add-flunarizina").disabled = data.doses.some(
      (dose) => dose.med === "flunarizina",
    );
  }

  async function loadDayDetail(date) {
    state.selectedDate = date;
    renderCalendarGrid();
    state.selectedDayData = await api(`/api/day?date=${encodeURIComponent(date)}`);
    renderDayDetail();
  }

  async function goCalendar() {
    showView("calendar");
    try {
      await loadMonth();
      if (state.selectedDate?.startsWith(`${state.currentMonth}-`)) {
        await loadDayDetail(state.selectedDate);
      }
    } catch (error) {
      handleError(error);
    }
  }

  function shiftMonth(delta) {
    const [year, month] = state.currentMonth.split("-").map(Number);
    const shifted = new Date(year, month - 1 + delta, 1, 12);
    state.currentMonth = `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}`;
    state.selectedDate = null;
    state.selectedDayData = null;
    $("#calendar-detail").hidden = true;
    loadMonth().catch(handleError);
  }

  function setChipValues(container, values) {
    for (const chip of $$(".chip", container)) {
      const selected = values.includes(chip.dataset.value);
      chip.classList.toggle("selected", selected);
      chip.setAttribute("aria-pressed", String(selected));
    }
  }

  function selectedChipValues(container) {
    return $$(".chip.selected", container).map((chip) => chip.dataset.value);
  }

  function syncEndTimeField() {
    const ongoing = $("#episode-ongoing").checked;
    $("#episode-end-time").disabled = ongoing;
    if (ongoing) $("#episode-end-time").value = "";
  }

  function openEpisodeForm(episode = null, date = localDate(), returnView = state.currentView) {
    state.editingEpisode = episode;
    state.episodeReturnView = returnView === "calendar" ? "calendar" : "today";
    $("#episode-form-title").textContent = episode ? "Editar dolor" : "Registrar dolor";
    $("#episode-intensity").value = String(episode?.intensity ?? 5);
    $("#episode-date").value = episode?.date ?? date;
    $("#episode-start-time").value = episode?.start_time ?? localTime();
    $("#episode-end-time").value = episode?.end_time ?? "";
    $("#episode-ongoing").checked = episode ? episode.end_time === null : true;
    $("#episode-notes").value = episode?.notes ?? "";
    setChipValues($("#symptom-chips"), episode?.symptoms ?? []);
    setChipValues($("#trigger-chips"), episode?.triggers ?? []);
    $("#episode-form-error").hidden = true;
    syncEndTimeField();
    updateIntensityDisplay();
    showView("episode");
  }

  function closeEpisodeForm() {
    if (state.episodeReturnView === "calendar") {
      showView("calendar");
    } else {
      showView("today");
    }
  }

  async function refreshVisibleData(date) {
    const tasks = [];
    if (date === localDate() || state.currentView === "today") tasks.push(loadToday());
    if (date.startsWith(`${state.currentMonth}-`) && state.monthData) tasks.push(loadMonth());
    if (state.selectedDate && state.selectedDate === date) tasks.push(loadDayDetail(date));
    await Promise.all(tasks);
  }

  function findRecord(type, id) {
    const sources = [state.todayData, state.selectedDayData].filter(Boolean);
    for (const data of sources) {
      const collection = type === "episode" ? data.episodes : data.doses;
      const record = collection.find((item) => item.id === id);
      if (record) return record;
    }
    return null;
  }

  async function editDose(dose) {
    const time = window.prompt("Hora de la toma (HH:MM)", dose.time);
    if (time === null) return;
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      showToast("Escribe una hora válida, por ejemplo 09:30.");
      return;
    }
    const notes = window.prompt("Notas (opcional)", dose.notes);
    if (notes === null) return;
    await api(`/api/doses/${dose.id}`, {
      method: "PUT",
      body: JSON.stringify({ time, notes }),
    });
    await refreshVisibleData(dose.date);
    showToast("Toma actualizada.");
  }

  async function handleRecordAction(event) {
    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;
    const card = actionButton.closest(".record-card");
    const type = card.dataset.type;
    const id = Number(card.dataset.id);
    const record = findRecord(type, id);
    if (!record) return;

    if (actionButton.dataset.action === "edit") {
      if (type === "episode") {
        openEpisodeForm(record, record.date, state.currentView);
      } else {
        try {
          await editDose(record);
        } catch (error) {
          handleError(error);
        }
      }
      return;
    }

    const label = type === "episode" ? "este episodio" : "esta toma";
    if (!window.confirm(`¿Seguro que quieres borrar ${label}?`)) return;
    try {
      await api(`/api/${type === "episode" ? "episodes" : "doses"}/${id}`, {
        method: "DELETE",
      });
      await refreshVisibleData(record.date);
      showToast("Registro borrado.");
    } catch (error) {
      handleError(error);
    }
  }

  async function addQuickDose(medication, button) {
    button.disabled = true;
    try {
      const now = new Date();
      await api("/api/doses", {
        method: "POST",
        body: JSON.stringify({
          date: localDate(now),
          time: localTime(now),
          med: medication,
        }),
      });
      await loadToday();
      showToast(medication === "migtan" ? "Migtan registrado." : "Flunarizina registrada.");
    } catch (error) {
      handleError(error);
    } finally {
      const alreadyTaken = state.todayData.doses.some(
        (dose) => dose.med === "flunarizina",
      );
      button.disabled = medication === "flunarizina" ? alreadyTaken : false;
    }
  }

  async function addDoseForSelectedDay(medication) {
    if (!state.selectedDate) return;
    const time = window.prompt("Hora de la toma (HH:MM)", localTime());
    if (time === null) return;
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      showToast("Escribe una hora válida, por ejemplo 09:30.");
      return;
    }
    try {
      await api("/api/doses", {
        method: "POST",
        body: JSON.stringify({
          date: state.selectedDate,
          time,
          med: medication,
        }),
      });
      await refreshVisibleData(state.selectedDate);
      showToast(medication === "migtan" ? "Migtan registrado." : "Flunarizina registrada.");
    } catch (error) {
      handleError(error);
    }
  }

  function handleError(error) {
    if (error instanceof AuthenticationError) return;
    console.error(error);
    showToast(error.message || "Ocurrió un error inesperado.");
  }

  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = $("button[type='submit']", event.currentTarget);
    const errorElement = $("#login-error");
    errorElement.hidden = true;
    submitButton.disabled = true;
    try {
      await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ pin: $("#pin").value }),
      });
      $("#pin").value = "";
      await goToday();
    } catch (error) {
      errorElement.textContent =
        error.message === "PIN incorrecto" ? "PIN incorrecto" : error.message;
      errorElement.hidden = false;
      $("#pin").select();
    } finally {
      submitButton.disabled = false;
    }
  });

  $("#add-migtan-button").addEventListener("click", (event) => {
    addQuickDose("migtan", event.currentTarget);
  });

  $("#add-flunarizina-button").addEventListener("click", (event) => {
    addQuickDose("flunarizina", event.currentTarget);
  });

  $("#add-episode-button").addEventListener("click", () => {
    openEpisodeForm(null, localDate(), "today");
  });

  $("#finish-episode-button").addEventListener("click", async (event) => {
    const id = Number(event.currentTarget.dataset.id);
    event.currentTarget.disabled = true;
    try {
      await api(`/api/episodes/${id}`, {
        method: "PUT",
        body: JSON.stringify({ end_time: localTime() }),
      });
      await loadToday();
      showToast("Hora de fin registrada.");
    } catch (error) {
      handleError(error);
    } finally {
      event.currentTarget.disabled = false;
    }
  });

  $("#episode-intensity").addEventListener("input", updateIntensityDisplay);
  $("#episode-ongoing").addEventListener("change", syncEndTimeField);

  for (const chipsContainer of [$("#symptom-chips"), $("#trigger-chips")]) {
    chipsContainer.addEventListener("click", (event) => {
      const chip = event.target.closest(".chip");
      if (!chip) return;
      const selected = !chip.classList.contains("selected");
      chip.classList.toggle("selected", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });
  }

  $("#episode-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = $("button[type='submit']", event.currentTarget);
    const errorElement = $("#episode-form-error");
    errorElement.hidden = true;
    submitButton.disabled = true;
    const payload = {
      date: $("#episode-date").value,
      start_time: $("#episode-start-time").value || null,
      end_time: $("#episode-ongoing").checked
        ? null
        : $("#episode-end-time").value || null,
      intensity: Number($("#episode-intensity").value),
      symptoms: selectedChipValues($("#symptom-chips")),
      triggers: selectedChipValues($("#trigger-chips")),
      notes: $("#episode-notes").value,
    };
    const originalDate = state.editingEpisode?.date;

    try {
      const savedEpisode = await api(
        state.editingEpisode
          ? `/api/episodes/${state.editingEpisode.id}`
          : "/api/episodes",
        {
          method: state.editingEpisode ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
      );
      const returnView = state.episodeReturnView;
      state.editingEpisode = null;
      if (returnView === "calendar") {
        state.currentMonth = savedEpisode.date.slice(0, 7);
        state.selectedDate = savedEpisode.date;
        showView("calendar");
        await loadMonth();
        await loadDayDetail(savedEpisode.date);
      } else {
        showView("today");
        await loadToday();
      }
      if (originalDate && originalDate !== savedEpisode.date && state.monthData) {
        await loadMonth();
      }
      showToast("Episodio guardado.");
    } catch (error) {
      if (!(error instanceof AuthenticationError)) {
        errorElement.textContent = error.message;
        errorElement.hidden = false;
      }
    } finally {
      submitButton.disabled = false;
    }
  });

  $("#episode-cancel-button").addEventListener("click", closeEpisodeForm);
  $("#episode-back-button").addEventListener("click", closeEpisodeForm);
  $("#today-records").addEventListener("click", handleRecordAction);
  $("#day-records").addEventListener("click", handleRecordAction);

  $("#calendar-grid").addEventListener("click", (event) => {
    const dayButton = event.target.closest("[data-date]");
    if (!dayButton) return;
    loadDayDetail(dayButton.dataset.date).catch(handleError);
  });

  $("#previous-month-button").addEventListener("click", () => shiftMonth(-1));
  $("#next-month-button").addEventListener("click", () => shiftMonth(1));

  $("#day-add-episode").addEventListener("click", () => {
    openEpisodeForm(null, state.selectedDate, "calendar");
  });
  $("#day-add-migtan").addEventListener("click", () => addDoseForSelectedDay("migtan"));
  $("#day-add-flunarizina").addEventListener("click", () =>
    addDoseForSelectedDay("flunarizina"),
  );

  $("#print-button").addEventListener("click", () => window.print());
  $("#export-button").addEventListener("click", () => {
    window.location.href = "/api/export.csv";
  });

  $("#bottom-nav").addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (!button) return;
    if (button.dataset.view === "today") {
      goToday();
    } else {
      goCalendar();
    }
  });

  updateIntensityDisplay();
  loadToday()
    .then(() => showView("today"))
    .catch((error) => {
      if (!(error instanceof AuthenticationError)) handleError(error);
    });
})();
