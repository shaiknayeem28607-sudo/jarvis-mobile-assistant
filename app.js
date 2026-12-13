const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const STORAGE = {
  tasks: "jarvis.tasks.v1",
  reminders: "jarvis.reminders.v1",
  history: "jarvis.history.v1",
  activity: "jarvis.activity.v1",
  homeAssistant: "jarvis.homeAssistantUrl.v1",
};
const APP_LAUNCHERS = [
  { names: ["google calendar", "calendar"], label: "Google Calendar", url: "https://calendar.google.com/" },
  { names: ["gmail", "google mail", "email"], label: "Gmail", url: "https://mail.google.com/" },
  { names: ["spotify"], label: "Spotify", url: "https://open.spotify.com/" },
  { names: ["github"], label: "GitHub", url: "https://github.com/" },
  { names: ["outlook", "microsoft outlook"], label: "Outlook", url: "https://outlook.live.com/mail/" },
];

function readStore(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch (error) {
    console.error(`Unable to read ${key} from local storage.`, error);
    return [];
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error(`Unable to save ${key} to local storage.`, error);
    showToast("Browser storage is unavailable. Your latest changes may not persist.");
  }
}

let tasks = readStore(STORAGE.tasks);
let reminders = readStore(STORAGE.reminders);
let history = readStore(STORAGE.history);
let activities = readStore(STORAGE.activity);
let toastTimer;
const sessionStartedAt = Date.now();
let wakeEnabled = false;
let wakeRecognition = null;
let wakeRestartTimer = null;
let wakeAwaitingCommandUntil = 0;
let wakeCommandInFlight = false;
let wakeSpeechToken = 0;
let voiceRecognition = null;
let homeAssistantAddress = "";
let selectedLocalModel = "";

function getPreferredSpeechVoice() {
  const voicePattern = /\b(female|aria|jenny|zira|samantha|karen|victoria|salli|joanna|emma|amy|ava|sara|sonia|libby|natasha|tessa|moira|fiona)\b/i;
  const language = navigator.language.toLowerCase();
  const languageBase = language.split("-")[0];
  return window.speechSynthesis.getVoices()
    .filter((voice) => voicePattern.test(`${voice.name} ${voice.voiceURI}`))
    .sort((a, b) => {
      const score = (voice) =>
        (voice.localService ? 2 : 0) +
        (voice.lang.toLowerCase() === language ? 4 : 0) +
        (voice.lang.toLowerCase().split("-")[0] === languageBase ? 1 : 0);
      return score(b) - score(a);
    })[0] || null;
}

function speakText(text, onComplete) {
  if (!("speechSynthesis" in window)) return false;
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = getPreferredSpeechVoice();
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  if (onComplete) {
    utterance.onend = onComplete;
    utterance.onerror = onComplete;
  }
  window.speechSynthesis.speak(utterance);
  return true;
}

function updateClock() {
  const now = new Date();
  $("#clock").textContent = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  $("#date").textContent = now.toLocaleDateString([], {
    weekday: "short",
    day: "2-digit",
    month: "short",
  }).replace(",", "").toUpperCase();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning," : hour < 18 ? "Good afternoon," : "Good evening,";
  $("#greeting").innerHTML = `${greeting} <em>Sir.</em>`;
}

function showToast(message) {
  $("#toastText").textContent = message;
  $("#toastAction").hidden = true;
  $("#responseToast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#responseToast").classList.remove("visible"), 3600);
}

function showAppLaunch(message, url) {
  showToast(message);
  const action = $("#toastAction");
  action.href = url;
  action.hidden = false;
  if (navigator.userActivation?.isActive) {
    const opened = window.open(url, "_blank");
    if (opened) opened.opener = null;
  }
}

function formatRelativeTime(timestamp) {
  const difference = Math.max(0, Date.now() - timestamp);
  if (difference < 60_000) return "just now";
  if (difference < 3_600_000) return `${Math.floor(difference / 60_000)}m ago`;
  if (difference < 86_400_000) return `${Math.floor(difference / 3_600_000)}h ago`;
  return new Date(timestamp).toLocaleDateString();
}

function renderActivity() {
  const list = $("#activityList");
  list.replaceChildren();
  if (!activities.length) {
    list.append(createEmptyState("Your recent commands and reminders will appear here."));
  }
  activities.slice(0, 3).forEach((activity) => {
    const item = document.createElement("div");
    item.className = "activity-item";
    const icon = document.createElement("span");
    icon.className = "activity-icon";
    icon.textContent = "✓";
    const text = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = activity.title;
    const detail = document.createElement("small");
    detail.textContent = `${activity.detail} · ${formatRelativeTime(activity.time)}`;
    text.append(title, detail);
    item.append(icon, text);
    list.append(item);
  });
}

function addActivity(title, detail) {
  activities.unshift({ title, detail, time: Date.now() });
  activities = activities.slice(0, 20);
  writeStore(STORAGE.activity, activities);
  renderActivity();
}

function saveExchange(command, response) {
  history.unshift({ command, response, time: Date.now() });
  history = history.slice(0, 50);
  writeStore(STORAGE.history, history);
  renderMemory();
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function addTask(text) {
  const cleanText = text.trim();
  if (!cleanText) return false;
  tasks.unshift({ id: makeId(), text: cleanText, done: false, createdAt: Date.now() });
  writeStore(STORAGE.tasks, tasks);
  renderTasks();
  return true;
}

function addReminder(text, delayMs) {
  const cleanText = text.trim();
  if (!cleanText || !Number.isFinite(delayMs) || delayMs <= 0) return false;
  reminders.push({ id: makeId(), text: cleanText, dueAt: Date.now() + delayMs, notified: false });
  reminders.sort((a, b) => a.dueAt - b.dueAt);
  writeStore(STORAGE.reminders, reminders);
  renderReminders();
  return true;
}

function renderTasks() {
  const list = $("#taskList");
  list.replaceChildren();
  const openTasks = tasks.filter((task) => !task.done);
  $("#taskCount").textContent = `${openTasks.length} OPEN`;
  if (tasks.length === 0) {
    list.append(createEmptyState("No tasks yet. Add one above or ask JARVIS."));
  }
  tasks.forEach((task) => {
    const row = document.createElement("div");
    row.className = `task-row${task.done ? " is-done" : ""}`;
    const toggle = document.createElement("button");
    toggle.className = "task-toggle";
    toggle.dataset.taskToggle = task.id;
    toggle.setAttribute("aria-label", task.done ? "Reopen task" : "Complete task");
    toggle.textContent = task.done ? "✓" : "";
    const label = document.createElement("span");
    label.textContent = task.text;
    const remove = document.createElement("button");
    remove.className = "task-remove";
    remove.dataset.taskRemove = task.id;
    remove.setAttribute("aria-label", "Delete task");
    remove.textContent = "×";
    row.append(toggle, label, remove);
    list.append(row);
  });
  updateDashboardStats();
}

function createEmptyState(message) {
  const empty = document.createElement("p");
  empty.className = "empty-state";
  empty.textContent = message;
  return empty;
}

function renderReminders() {
  const list = $("#reminderList");
  list.replaceChildren();
  const upcoming = reminders.filter((reminder) => !reminder.notified);
  if (!upcoming.length) {
    list.append(createEmptyState("No upcoming reminders."));
    updateDashboardStats();
    return;
  }
  upcoming.forEach((reminder) => {
    const row = document.createElement("div");
    row.className = "task-row reminder-row";
    const label = document.createElement("span");
    label.textContent = reminder.text;
    const due = document.createElement("small");
    due.textContent = new Date(reminder.dueAt).toLocaleString([], {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });
    const remove = document.createElement("button");
    remove.className = "task-remove";
    remove.dataset.reminderRemove = reminder.id;
    remove.setAttribute("aria-label", "Delete reminder");
    remove.textContent = "×";
    row.append(label, due, remove);
    list.append(row);
  });
  updateDashboardStats();
}

function updateDashboardStats() {
  const openCount = tasks.filter((task) => !task.done).length;
  const completedCount = tasks.length - openCount;
  $("#openTaskMetric").textContent = String(openCount).padStart(2, "0");
  $("#taskSummary").textContent = `${tasks.length} total · ${completedCount} complete`;
  $("#taskProgress").style.width = tasks.length ? `${Math.round(completedCount / tasks.length * 100)}%` : "0%";
  $("#taskBadge").textContent = String(openCount);
  $("#taskModuleDetail").textContent = `${openCount} open · ${completedCount} done`;
  $("#memoryBadge").textContent = String(history.length);
  $("#memoryModuleDetail").textContent = `${history.length} saved exchanges`;

  const nextReminder = reminders
    .filter((reminder) => !reminder.notified)
    .sort((a, b) => a.dueAt - b.dueAt)[0];
  if (nextReminder) {
    const remaining = Math.max(0, nextReminder.dueAt - Date.now());
    const minutes = Math.ceil(remaining / 60_000);
    const label = remaining === 0 ? "Due now" : minutes < 60 ? `In ${minutes}m` : minutes < 1_440
      ? `In ${Math.floor(minutes / 60)}h ${minutes % 60}m`
      : `In ${Math.ceil(minutes / 1_440)}d`;
    $("#nextReminderMetric").textContent = label;
    $("#nextReminderDetail").textContent = nextReminder.text;
  } else {
    $("#nextReminderMetric").textContent = "—";
    $("#nextReminderDetail").textContent = "No upcoming reminders";
  }

  const elapsedSeconds = Math.floor((Date.now() - sessionStartedAt) / 1000);
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;
  $("#sessionDuration").textContent = hours
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  renderDashboardTimeline();
}

function renderDashboardTimeline() {
  const timeline = $("#missionTimeline");
  if (!timeline) return;
  timeline.replaceChildren();
  const items = [
    ...reminders.filter((reminder) => !reminder.notified).map((reminder) => ({
      text: reminder.text,
      when: reminder.dueAt,
      type: "REMINDER",
    })),
    ...tasks.filter((task) => !task.done).map((task) => ({
      text: task.text,
      when: task.createdAt,
      type: "TASK",
    })),
  ].sort((a, b) => {
    if (a.type !== b.type) return a.type === "REMINDER" ? -1 : 1;
    return a.type === "REMINDER" ? a.when - b.when : b.when - a.when;
  }).slice(0, 4);

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "timeline-empty";
    empty.textContent = "No active tasks or reminders. You’re all clear.";
    timeline.append(empty);
    return;
  }
  items.forEach((entry) => {
    const row = document.createElement("div");
    row.className = "timeline-entry";
    const time = document.createElement("time");
    if (entry.type === "TASK") {
      time.textContent = "OPEN";
    } else {
      const remaining = entry.when - Date.now();
      time.textContent = remaining <= 0
        ? "NOW"
        : remaining < 3_600_000
          ? `IN ${Math.ceil(remaining / 60_000)}M`
          : new Date(entry.when).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    const label = document.createElement("span");
    label.textContent = entry.text;
    const type = document.createElement("small");
    type.textContent = entry.type;
    row.append(time, label, type);
    timeline.append(row);
  });
}

function renderMemory() {
  const list = $("#memoryList");
  list.replaceChildren();
  if (!history.length) {
    list.append(createEmptyState("Your recent assistant conversations will appear here."));
  }
  history.forEach((entry) => {
    const item = document.createElement("article");
    item.className = "memory-entry";
    const question = document.createElement("strong");
    question.textContent = entry.command;
    const answer = document.createElement("p");
    answer.textContent = entry.response;
    const date = document.createElement("small");
    date.textContent = new Date(entry.time).toLocaleString();
    item.append(question, answer, date);
    list.append(item);
  });
}

function switchView(view) {
  const views = {
    command: { title: "COMMAND CENTER", element: $(".primary-panel") },
    systems: { title: "SYSTEMS MONITOR", element: $("#systemsView") },
    memory: { title: "MEMORY ARCHIVE", element: $("#memoryView") },
    tasks: { title: "TASKS & REMINDERS", element: $("#tasksView") },
    apps: { title: "APP LAUNCHER", element: $("#appsView") },
  };
  Object.entries(views).forEach(([name, entry]) => {
    entry.element.hidden = name !== view;
  });
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  $("#viewTitle").textContent = views[view].title;
  if (view === "memory") renderMemory();
  if (view === "tasks") {
    renderTasks();
    renderReminders();
  }
}

function normalizeHomeAssistantAddress(value) {
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return "";
    return url.href.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function initializeHomeAssistantAddress() {
  try {
    homeAssistantAddress = normalizeHomeAssistantAddress(localStorage.getItem(STORAGE.homeAssistant) || "");
  } catch (error) {
    console.error("Unable to read the Home Assistant address.", error);
    homeAssistantAddress = "";
  }
  $("#homeAssistantUrl").value = homeAssistantAddress;
  $("#homeAssistantOpen").disabled = !homeAssistantAddress;
  $("#homeAssistantStatus").textContent = homeAssistantAddress
    ? "Address saved in this browser."
    : "Enter your local or cloud Home Assistant URL.";
}

function updateFileScope(folder) {
  const displayName = folder ? folder.split(/[\\/]/).filter(Boolean).pop() : "";
  $("#fileScopeStatus").textContent = displayName || "Not selected";
  $("#fileScopeDetail").textContent = folder
    ? `Scoped to: ${folder}`
    : "JARVIS can only access a folder you choose.";
}

function chooseDefaultModel(models) {
  const storedModel = localStorage.getItem("jarvis.localModel.v1");
  if (storedModel && models.includes(storedModel)) return storedModel;
  return models.find((model) => model === "llama3.2:3b")
    || models.find((model) => model.startsWith("qwen3"))
    || models[0]
    || "";
}

function displayModels(result) {
  const select = $("#localModel");
  select.replaceChildren();
  $("#ollamaState").textContent = result.connected ? "CONNECTED" : "OFFLINE";
  $("#ollamaDetail").textContent = result.message;
  $("#localAiModuleStatus").textContent = result.connected ? "Ollama · local" : "Local model unavailable";

  if (!result.models.length) {
    const option = document.createElement("option");
    option.textContent = result.connected ? "No models installed" : "Ollama unavailable";
    select.append(option);
    select.disabled = true;
    selectedLocalModel = "";
    return;
  }

  result.models.forEach((model) => {
    const option = document.createElement("option");
    option.value = model;
    option.textContent = model;
    select.append(option);
  });
  selectedLocalModel = chooseDefaultModel(result.models);
  select.value = selectedLocalModel;
  select.disabled = false;
  try {
    localStorage.setItem("jarvis.localModel.v1", selectedLocalModel);
  } catch (error) {
    console.error("Unable to save the selected local model.", error);
  }
}

async function refreshLocalModels() {
  if (!window.jarvisDesktop) {
    showToast("Run the Windows desktop build to connect local Ollama models.");
    return;
  }
  $("#ollamaState").textContent = "CHECKING";
  try {
    displayModels(await window.jarvisDesktop.listModels());
  } catch (error) {
    $("#ollamaState").textContent = "ERROR";
    $("#ollamaDetail").textContent = error.message;
    showToast(`Could not check Ollama: ${error.message}`);
  }
}

async function initializeDesktopAssistant() {
  if (!window.jarvisDesktop) {
    $("#ollamaState").textContent = "DESKTOP ONLY";
    $("#ollamaDetail").textContent = "Open the Windows desktop build to use local Ollama and PC controls.";
    $("#localModel").disabled = true;
    $("#localAiModuleStatus").textContent = "Desktop build required";
    return;
  }
  document.body.classList.add("desktop-app");
  try {
    const status = await window.jarvisDesktop.getStatus();
    $("#coreCount").textContent = `${status.processorCount} CORES`;
    $("#cpuValue").textContent = String(status.processorCount);
    $("#memoryValue").textContent = `${status.memory.usedPercent}% USED`;
    $("#memoryResource").textContent = `${status.memory.freeGB} GB FREE`;
    updateFileScope(status.selectedFolder);
    displayModels(status.ollama);
    if (homeAssistantAddress) {
      await window.jarvisDesktop.setHomeAssistantUrl(homeAssistantAddress);
    }
  } catch (error) {
    $("#ollamaState").textContent = "ERROR";
    $("#ollamaDetail").textContent = error.message;
    showToast(`Desktop bridge error: ${error.message}`);
  }
}

async function processCommand(rawCommand) {
  const command = rawCommand.trim();
  if (!command) return;
  let commandToken = 0;
  if (wakeEnabled) {
    wakeCommandInFlight = true;
    commandToken = ++wakeSpeechToken;
    wakeRecognition?.stop();
  }
  const lower = command.toLowerCase();
  let response;
  let launchUrl = "";

  const addTaskMatch = lower.match(/^(?:add|create)\s+(?:a\s+)?task\s*:?\s*(.+)$/);
  const reminderMatch = command.match(/^remind me to\s+(.+?)\s+in\s+(\d+)\s+(second|seconds|minute|minutes|hour|hours|day|days)$/i);
  const launchRequest = lower.match(/^(?:open|launch|start)\s+(?:the\s+)?(.+?)\s*[.!?]*$/);
  const requestedApp = launchRequest?.[1].trim();
  const nativeAppName = {
    notepad: "notepad",
    calculator: "calculator",
    calc: "calculator",
    paint: "paint",
    "file explorer": "file_explorer",
    explorer: "file_explorer",
    settings: "windows_settings",
    "windows settings": "windows_settings",
  }[requestedApp];

  if (addTaskMatch) {
    const taskText = command.slice(addTaskMatch.index + addTaskMatch[0].indexOf(addTaskMatch[1]));
    addTask(taskText);
    response = `Task added: ${taskText}.`;
  } else if (reminderMatch) {
    const [, reminderText, amount, unit] = reminderMatch;
    const unitMs = unit.startsWith("second") ? 1000 : unit.startsWith("minute") ? 60_000 : unit.startsWith("hour") ? 3_600_000 : 86_400_000;
    const delay = Number(amount) * unitMs;
    if (delay > 365 * 86_400_000) {
      response = "Please schedule reminders within the next year.";
    } else {
      addReminder(reminderText, delay);
      response = `Reminder set for ${new Date(Date.now() + delay).toLocaleString()}: ${reminderText}.`;
    }
  } else if (/^(?:show|list|what are my)\s+(?:my\s+)?tasks?\??$/.test(lower)) {
    const openTasks = tasks.filter((task) => !task.done);
    response = openTasks.length
      ? `You have ${openTasks.length} open task${openTasks.length === 1 ? "" : "s"}: ${openTasks.map((task) => task.text).join("; ")}.`
      : "You have no open tasks.";
  } else if (/^(?:open|show|launch)\s+(?:the\s+)?apps?(?:\s+launcher)?$/.test(lower)) {
    switchView("apps");
    response = "App launcher is open.";
  } else if (nativeAppName && window.jarvisDesktop) {
    try {
      const result = await window.jarvisDesktop.launchApp(nativeAppName);
      response = result.message;
    } catch (error) {
      response = `Could not launch that app: ${error.message}`;
    }
  } else if (nativeAppName) {
    switchView("apps");
    response = "Open Apps in the Windows desktop build to launch native PC apps.";
  } else if (requestedApp && (launchRequest || lower.startsWith("open "))) {
    const app = APP_LAUNCHERS.find((entry) => entry.names.includes(requestedApp));
    if (app) {
      launchUrl = app.url;
      response = `Opening ${app.label}.`;
    } else if (requestedApp === "home assistant" || requestedApp === "homeassistant") {
      if (homeAssistantAddress) {
        if (window.jarvisDesktop) {
          try {
            const result = await window.jarvisDesktop.launchApp("home_assistant");
            response = result.message;
          } catch (error) {
            response = `Could not open Home Assistant: ${error.message}`;
          }
        } else {
          launchUrl = homeAssistantAddress;
          response = "Opening your Home Assistant instance.";
        }
      } else {
        switchView("apps");
        response = "Add your Home Assistant address in the Apps panel first.";
      }
    } else {
      switchView("apps");
      response = "I don’t have that app in the launcher yet. Choose from Apps or configure Home Assistant there.";
    }
  } else if (lower.includes("reminder")) {
    switchView("tasks");
    response = "Reminder manager is open. Try “remind me to stretch in 10 minutes”.";
  } else if (lower.includes("task")) {
    switchView("tasks");
    response = "Task manager is open. You can add, complete, or remove tasks there.";
  } else if (lower.includes("system") || lower.includes("overview")) {
    switchView("systems");
    response = "Live system diagnostics are open. I can report browser device and connection details.";
  } else if (lower.includes("security") || lower.includes("scan")) {
    response = "This browser-only demo cannot scan your device. No system access is connected.";
  } else if (lower.includes("hello") || lower === "hi") {
    response = "Good to see you. Your tasks, reminders, and local memory are ready.";
  } else if (lower.includes("weather") || lower.includes("temperature")) {
    response = "Live weather is not connected. I can show local browser and device diagnostics in Systems.";
  } else if (lower.includes("time")) {
    response = `The current time is ${$("#clock").textContent}.`;
  } else if (lower.includes("memory") || lower.includes("history")) {
    switchView("memory");
    response = "Your locally saved conversation history is open.";
  } else if (window.jarvisDesktop) {
    if (!selectedLocalModel) {
      showToast("No local model selected. Check Systems → Local AI.");
      return;
    }
    document.body.classList.add("thinking");
    $("#localAiModuleStatus").textContent = `Thinking · ${selectedLocalModel}`;
    showToast(`Thinking locally with ${selectedLocalModel}…`);
    try {
      const result = await window.jarvisDesktop.chat(selectedLocalModel, command);
      response = result.text;
    } catch (error) {
      document.body.classList.remove("thinking");
      $("#localAiModuleStatus").textContent = "Local model unavailable";
      const message = `Local AI error: ${error.message}`;
      showToast(message);
      addActivity("Local AI error", error.message);
      saveExchange(command, message);
      $("#commandInput").value = "";
      return;
    }
  } else {
    response = `I can help with tasks, reminders, time, and browser diagnostics. A desktop build is required for local AI and PC control.`;
  }

  document.body.classList.remove("thinking");
  if (window.jarvisDesktop) $("#localAiModuleStatus").textContent = "Local command engine";
  if (launchUrl) showAppLaunch(response, launchUrl);
  else showToast(response);
  addActivity("Command executed", command.length > 32 ? `${command.slice(0, 32)}…` : command);
  saveExchange(command, response);
  $("#commandInput").value = "";

  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const resumeWakeListener = () => {
      if (!wakeEnabled || !wakeCommandInFlight || commandToken !== wakeSpeechToken) return;
      wakeCommandInFlight = false;
      wakeRestartTimer = setTimeout(startWakeListener, 700);
    };
    speakText(response, wakeEnabled ? resumeWakeListener : undefined);
  } else if (wakeEnabled) {
    wakeCommandInFlight = false;
    wakeRestartTimer = setTimeout(startWakeListener, 700);
  }
}

function updateDiagnostics() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const online = navigator.onLine;
  $("#sidebarNetwork").textContent = online ? "ONLINE" : "OFFLINE";
  $("#connectionState").textContent = online ? "ONLINE" : "OFFLINE";
  $("#connectionDetail").textContent = connection
    ? `${connection.effectiveType || "Network"}${connection.downlink ? ` · ${connection.downlink} Mbps` : ""}`
    : "Browser network status";
  $("#networkMetric").textContent = online ? "ON" : "OFF";
  $("#networkLabel").textContent = online ? "CONNECTED" : "OFFLINE";
  $("#coreCount").textContent = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} CORES` : "NOT EXPOSED";
  $("#memoryValue").textContent = navigator.deviceMemory ? `~${navigator.deviceMemory} GB` : "NOT EXPOSED";
  $("#cpuValue").textContent = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency}` : "N/A";
  $("#memoryResource").textContent = navigator.deviceMemory ? `~${navigator.deviceMemory} GB` : "N/A";
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown";
  $("#timezoneValue").textContent = zone.split("/").pop().replaceAll("_", " ");
  $("#timezoneShort").textContent = zone.toUpperCase();
  $("#localeValue").textContent = `${navigator.language} · local timezone`;
  const recognitionAvailable = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  $("#voiceState").textContent = recognitionAvailable ? "AVAILABLE" : "NOT SUPPORTED";
  $("#voiceModuleStatus").textContent = recognitionAvailable ? "Ready when requested" : "Not supported here";
  $("#voiceTileStatus").textContent = recognitionAvailable ? "Available" : "Not supported";
  $("#networkModuleStatus").textContent = online ? "Browser online" : "Offline";
  $("#batteryLabel").textContent = navigator.onLine ? "SECURE SESSION" : "NO CONNECTION";
  $("#connectionState").classList.toggle("offline", !online);
  if (navigator.storage?.estimate) {
    navigator.storage.estimate().then(({ usage, quota }) => {
      if (usage == null || quota == null || quota === 0) return;
      $("#storageValue").textContent = `${(usage / 1_048_576).toFixed(1)} MB`;
      $("#memoryStatus").textContent = `This browser uses ${(usage / 1_048_576).toFixed(1)} MB of ${(quota / 1_048_576).toFixed(0)} MB available storage. Data remains on this device.`;
    }).catch((error) => console.error("Unable to read browser storage estimate.", error));
  } else {
    $("#storageValue").textContent = "AVAILABLE";
  }
}

function checkReminders() {
  const now = Date.now();
  let changed = false;
  reminders.forEach((reminder) => {
    if (reminder.notified || reminder.dueAt > now) return;
    reminder.notified = true;
    changed = true;
    const message = `Reminder: ${reminder.text}`;
    showToast(message);
    addActivity("Reminder", reminder.text);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("JARVIS reminder", { body: reminder.text });
    }
    speakText(message);
  });
  if (changed) {
    writeStore(STORAGE.reminders, reminders);
    renderReminders();
  }
}

$("#sendButton").addEventListener("click", () => processCommand($("#commandInput").value));
$("#commandInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter") processCommand(event.target.value);
});
$$(".suggestions button").forEach((button) => {
  button.addEventListener("click", () => processCommand(button.dataset.prompt));
});

function startVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    showToast("Voice recognition is not supported in this browser.");
    return;
  }
  const recognition = new Recognition();
  voiceRecognition = recognition;
  if (wakeRecognition) wakeRecognition.stop();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  $("#voiceButton").classList.add("listening");
  $("#inlineMic").classList.add("listening");
  $("#orbCaption").textContent = "Listening";
  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    $("#commandInput").value = transcript;
    processCommand(transcript);
  };
  recognition.onerror = () => showToast("I could not hear that clearly. Please try again.");
  recognition.onend = () => {
    if (voiceRecognition === recognition) voiceRecognition = null;
    $("#voiceButton").classList.remove("listening");
    $("#inlineMic").classList.remove("listening");
    if (wakeEnabled) {
      if (!wakeCommandInFlight) {
        wakeRestartTimer = setTimeout(startWakeListener, 700);
      }
    } else {
      $("#orbCaption").textContent = "Tap to speak";
    }
  };
  recognition.start();
}

function updateWakeWordUI() {
  const toggle = $("#wakeToggle");
  toggle.setAttribute("aria-pressed", String(wakeEnabled));
  toggle.classList.toggle("is-on", wakeEnabled);
  toggle.querySelector("span").textContent = wakeEnabled ? "WAKE: ON" : "WAKE: OFF";
  $("#wakeStatus").textContent = wakeEnabled ? "Listening for “Jarvis” · active in this tab" : "Microphone off";
  $("#orbCaption").textContent = wakeEnabled ? "Say “Jarvis” to wake" : "Tap to speak";
  $("#voiceButton").classList.toggle("listening", wakeEnabled && Boolean(wakeRecognition));
}

function setWakeWordEnabled(enabled) {
  wakeEnabled = enabled;
  wakeAwaitingCommandUntil = 0;
  clearTimeout(wakeRestartTimer);
  if (!enabled) {
    wakeCommandInFlight = false;
    wakeSpeechToken++;
    const activeRecognition = wakeRecognition;
    wakeRecognition = null;
    activeRecognition?.stop();
    document.body.classList.remove("wake-active");
  }
  updateWakeWordUI();
  if (enabled) startWakeListener();
}

function startWakeListener() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!wakeEnabled || voiceRecognition || wakeRecognition || document.hidden) return;
  if (!Recognition) {
    setWakeWordEnabled(false);
    showToast("Wake word detection is not supported in this browser.");
    return;
  }

  const recognition = new Recognition();
  wakeRecognition = recognition;
  recognition.lang = "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    if (wakeRecognition !== recognition) return;
    document.body.classList.add("wake-active");
    updateWakeWordUI();
  };
  recognition.onresult = (event) => {
    for (let index = event.resultIndex; index < event.results.length; index++) {
      const result = event.results[index];
      if (!result.isFinal) continue;
      const transcript = result[0].transcript.trim();
      const wakeMatch = transcript.match(/\b(?:hey\s+)?jarvis\b/i);
      let command = "";

      if (wakeAwaitingCommandUntil > Date.now()) {
        wakeAwaitingCommandUntil = 0;
        command = wakeMatch
          ? transcript.slice(wakeMatch.index + wakeMatch[0].length).replace(/^[\s,.:;!?-]+/, "")
          : transcript;
      } else if (wakeMatch) {
        command = transcript.slice(wakeMatch.index + wakeMatch[0].length).replace(/^[\s,.:;!?-]+/, "");
      } else {
        continue;
      }

      if (!command) {
        wakeAwaitingCommandUntil = Date.now() + 8_000;
        $("#wakeStatus").textContent = "Wake word heard · say a command";
        $("#orbCaption").textContent = "Listening for your command";
        showToast("I’m listening. Say a command within 8 seconds.");
        continue;
      }

      $("#commandInput").value = command;
      processCommand(command);
      return;
    }
  };
  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      setWakeWordEnabled(false);
      showToast("Microphone access was denied. Allow it in your browser to use wake word.");
    } else if (event.error === "audio-capture") {
      setWakeWordEnabled(false);
      showToast("No microphone was found. Connect a microphone and try again.");
    } else if (event.error !== "no-speech" && event.error !== "aborted") {
      showToast(`Wake word listening stopped: ${event.error}.`);
    }
  };
  recognition.onend = () => {
    if (wakeRecognition === recognition) wakeRecognition = null;
    document.body.classList.remove("wake-active");
    if (wakeEnabled && !wakeCommandInFlight && !voiceRecognition && !document.hidden) {
      wakeRestartTimer = setTimeout(startWakeListener, 650);
    }
  };

  try {
    recognition.start();
  } catch (error) {
    wakeRecognition = null;
    setWakeWordEnabled(false);
    console.error("Unable to start browser wake-word recognition.", error);
    showToast("Could not start microphone listening. Check browser microphone permissions.");
  }
}

$("#voiceButton").addEventListener("click", startVoice);
$("#inlineMic").addEventListener("click", startVoice);
$("#wakeToggle").addEventListener("click", () => {
  if (wakeEnabled) {
    setWakeWordEnabled(false);
    showToast("Wake word disabled. Microphone listening stopped.");
    return;
  }
  if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
    showToast("Wake word detection is not supported in this browser.");
    return;
  }
  setWakeWordEnabled(true);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && wakeRecognition) {
    wakeRecognition.stop();
    document.body.classList.remove("wake-active");
  } else if (!document.hidden && wakeEnabled) {
    startWakeListener();
  }
});
$$(".nav-item, .stat-card[data-view], .text-action[data-view]").forEach((item) => {
  item.addEventListener("click", () => switchView(item.dataset.view));
});

$$(".quick-command").forEach((button) => {
  button.addEventListener("click", () => {
    const action = button.dataset.action;
    if (action === "new-task") {
      switchView("tasks");
      $("#taskInput").focus();
    } else if (action === "new-reminder") {
      $("#commandInput").value = "remind me to ";
      $("#commandInput").focus();
      showToast("Add a reminder and time, for example: “remind me to stretch in 10 minutes”.");
    } else if (action === "voice") {
      startVoice();
    } else if (action === "systems") {
      switchView("systems");
      showToast("Showing live browser and device diagnostics.");
    }
  });
});

$$("[data-native-app]").forEach((button) => {
  button.addEventListener("click", async () => {
    if (!window.jarvisDesktop) {
      showToast("Native Windows app launching is available in the desktop build.");
      return;
    }
    try {
      const result = await window.jarvisDesktop.launchApp(button.dataset.nativeApp);
      showToast(result.message);
    } catch (error) {
      showToast(`Could not launch the app: ${error.message}`);
    }
  });
});

$("#homeAssistantForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const address = normalizeHomeAssistantAddress($("#homeAssistantUrl").value);
  if (!address) {
    $("#homeAssistantStatus").textContent = "Enter a valid http:// or https:// address without credentials or tokens.";
    showToast("That Home Assistant address is not valid.");
    return;
  }
  try {
    localStorage.setItem(STORAGE.homeAssistant, address);
    if (window.jarvisDesktop) await window.jarvisDesktop.setHomeAssistantUrl(address);
    homeAssistantAddress = address;
    $("#homeAssistantUrl").value = address;
    $("#homeAssistantOpen").disabled = false;
    $("#homeAssistantStatus").textContent = "Address saved in this browser.";
    showToast("Home Assistant address saved locally.");
  } catch (error) {
    console.error("Unable to save the Home Assistant address.", error);
    showToast("Could not save the address in browser storage.");
  }
});

$("#homeAssistantOpen").addEventListener("click", async () => {
  if (!homeAssistantAddress) return;
  if (window.jarvisDesktop) {
    try {
      const result = await window.jarvisDesktop.launchApp("home_assistant");
      showToast(result.message);
    } catch (error) {
      showToast(`Could not open Home Assistant: ${error.message}`);
    }
  } else {
    showAppLaunch("Opening Home Assistant.", homeAssistantAddress);
  }
});

$("#chooseFolder").addEventListener("click", async () => {
  if (!window.jarvisDesktop) {
    showToast("Folder access is available in the Windows desktop build.");
    return;
  }
  try {
    const result = await window.jarvisDesktop.chooseFolder();
    if (!result.canceled) {
      updateFileScope(result.folder);
      showToast("File access is limited to the folder you selected.");
    }
  } catch (error) {
    showToast(`Could not select a folder: ${error.message}`);
  }
});

$("#refreshModels").addEventListener("click", refreshLocalModels);
$("#localModel").addEventListener("change", (event) => {
  selectedLocalModel = event.currentTarget.value;
  try {
    localStorage.setItem("jarvis.localModel.v1", selectedLocalModel);
  } catch (error) {
    console.error("Unable to save the selected local model.", error);
  }
  $("#ollamaDetail").textContent = `Using ${selectedLocalModel} from local Ollama.`;
});

$("#focusButton").addEventListener("click", () => {
  const enabled = document.body.classList.toggle("focus-mode");
  $("#focusButton span").textContent = enabled ? "Exit focus mode" : "Focus mode";
  $("#focusButton").setAttribute("aria-pressed", String(enabled));
});

$("#dashboardSearch").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    const command = event.currentTarget.value;
    event.currentTarget.value = "";
    processCommand(command);
  }
  if (event.key === "Escape") event.currentTarget.blur();
});

$("#homeAssistantUrl").addEventListener("input", (event) => {
  const enteredAddress = normalizeHomeAssistantAddress(event.currentTarget.value);
  $("#homeAssistantOpen").disabled = !enteredAddress || enteredAddress !== homeAssistantAddress;
});

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#dashboardSearch").focus();
  }
});

$("#taskForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("#taskInput").value.trim();
  if (!text) return;
  addTask(text);
  addActivity("Task added", text);
  $("#taskInput").value = "";
  showToast(`Task added: ${text}.`);
});

$("#taskList").addEventListener("click", (event) => {
  const toggleId = event.target.dataset.taskToggle;
  const removeId = event.target.dataset.taskRemove;
  if (toggleId) {
    tasks = tasks.map((task) => task.id === toggleId ? { ...task, done: !task.done } : task);
    writeStore(STORAGE.tasks, tasks);
    renderTasks();
  } else if (removeId) {
    tasks = tasks.filter((task) => task.id !== removeId);
    writeStore(STORAGE.tasks, tasks);
    renderTasks();
  }
});

$("#reminderList").addEventListener("click", (event) => {
  const removeId = event.target.dataset.reminderRemove;
  if (!removeId) return;
  reminders = reminders.filter((reminder) => reminder.id !== removeId);
  writeStore(STORAGE.reminders, reminders);
  renderReminders();
});

$("#enableNotifications").addEventListener("click", async () => {
  if (!("Notification" in window)) {
    showToast("This browser does not support desktop notifications.");
    return;
  }
  const permission = await Notification.requestPermission();
  showToast(permission === "granted" ? "Reminder alerts enabled on this device." : "Notification permission was not granted.");
});

$("#clearMemory").addEventListener("click", () => {
  history = [];
  writeStore(STORAGE.history, history);
  renderMemory();
  showToast("Conversation history cleared.");
});

$("#clearActivity").addEventListener("click", () => {
  activities = [];
  writeStore(STORAGE.activity, activities);
  renderActivity();
  showToast("Recent activity cleared.");
});
$("#themeButton").addEventListener("click", () => document.body.classList.toggle("bright-mode"));

if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.error("Unable to register the offline app worker.", error);
    });
  });
}

window.addEventListener("online", updateDiagnostics);
window.addEventListener("offline", updateDiagnostics);
if (navigator.connection?.addEventListener) navigator.connection.addEventListener("change", updateDiagnostics);

updateClock();
updateDiagnostics();
initializeHomeAssistantAddress();
initializeDesktopAssistant();
renderActivity();
renderTasks();
renderReminders();
renderMemory();
setInterval(updateClock, 1000);
setInterval(updateDashboardStats, 1000);
setInterval(checkReminders, 5000);
checkReminders();
