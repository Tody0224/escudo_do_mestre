const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function createBoardContext() {
  const messages = [];
  const alerts = [];
  const status = { textContent: "" };
  const state = {
    activeCampaignId: 1,
    boardGameMode: true,
    boardSceneId: 1,
    boardSceneHistory: [],
    scene_links: [],
    campaign_sounds: [],
    scenes: [{ id: 1, campaign_id: 1, position: 0 }, { id: 2, campaign_id: 1, position: 1 }]
  };
  const context = vm.createContext({
    state,
    URL,
    URLSearchParams,
    document: { getElementById: () => null },
    window: {
      location: { href: "http://127.0.0.1/?board_game_scene=1" },
      history: { replaceState(_state, _title, url) { this.url = url; } },
      addEventListener() {},
      setTimeout,
      clearTimeout
    },
    boardSyncChannel: { postMessage(message) { messages.push(message); } },
    $: () => status,
    alert(message) { alerts.push(message); }
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "web", "js", "board.js"), "utf8"),
    context
  );
  vm.runInContext("renderAll = () => {}", context);
  return { context, state, status, messages, alerts };
}

test("advancing updates the master and synchronizes the game without requiring it", async () => {
  const { context, state, messages, alerts, status } = createBoardContext();
  state.boardGameMode = false;
  const timeouts = [];
  context.window.setTimeout = (callback) => { timeouts.push(callback); return timeouts.length; };
  context.advanceBoardScene(2);
  assert.equal(state.boardSceneId, 2);
  assert.equal(messages[0].action, "scene");
  assert.equal(messages[0].sceneId, 2);
  timeouts[0]();
  assert.equal(alerts.length, 0);
  assert.match(status.textContent, /nenhuma janela de jogo respondeu/i);
  context.advanceBoardScene(1);
  assert.equal(state.boardSceneId, 2);
  assert.match(alerts[0], /não está disponível/);
});

test("advancing the master is acknowledged after the game changes scene", async () => {
  const master = createBoardContext();
  const game = createBoardContext();
  master.state.boardGameMode = false;
  master.context.advanceBoardScene(2);
  await game.context.handleBoardPresentation(master.messages[0]);
  master.context.acknowledgeBoardPresentation(
    game.messages.find((message) => message.type === "presentation-ack")
  );
  assert.equal(master.state.boardSceneId, 2);
  assert.equal(game.state.boardSceneId, 2);
  assert.match(master.status.textContent, /Cena exibida/);
});

test("returning follows the visited branch and synchronizes the game", async () => {
  const master = createBoardContext();
  const game = createBoardContext();
  master.state.boardGameMode = false;
  for (const entry of [master, game]) {
    entry.state.scenes.push({ id: 3, campaign_id: 1, position: 2 });
    entry.state.scene_links = [
      { campaign_id: 1, from_scene_id: 1, to_scene_id: 3 },
      { campaign_id: 1, from_scene_id: 2, to_scene_id: 3 }
    ];
  }
  master.context.advanceBoardScene(3);
  await game.context.handleBoardPresentation(master.messages.at(-1));
  master.context.acknowledgeBoardPresentation(game.messages.findLast((message) => message.type === "presentation-ack"));
  master.context.returnBoardScene(1);
  await game.context.handleBoardPresentation(master.messages.at(-1));
  master.context.acknowledgeBoardPresentation(game.messages.findLast((message) => message.type === "presentation-ack"));
  assert.equal(master.state.boardSceneId, 1);
  assert.equal(game.state.boardSceneId, 1);
  assert.equal(master.state.boardSceneHistory.length, 0);
  assert.match(master.status.textContent, /Cena exibida/);
  assert.equal(master.alerts.length, 0);
});

test("back navigation works without a game window and resets history on a manual scene change", () => {
  const { context, state, messages, alerts } = createBoardContext();
  const callbacks = new Map();
  let nextId = 0;
  context.window.setTimeout = (callback) => { callbacks.set(++nextId, callback); return nextId; };
  context.window.clearTimeout = (id) => callbacks.delete(id);
  state.boardGameMode = false;
  context.advanceBoardScene(2);
  context.returnBoardScene(1);
  assert.equal(state.boardSceneId, 1);
  assert.equal(messages.at(-1).sceneId, 1);
  assert.equal(callbacks.size, 1);
  callbacks.values().next().value();
  assert.equal(alerts.length, 0);
  context.advanceBoardScene(2);
  context.openSceneBoard(1);
  assert.equal(state.boardSceneHistory.length, 0);
});

test("scene acknowledgment is sent only after the game changes scene", async () => {
  const { context, state, messages } = createBoardContext();
  await context.handleBoardPresentation({
    campaignId: 1, action: "scene", sceneId: 2, requestId: "ok"
  });
  assert.equal(state.boardSceneId, 2);
  assert.match(context.window.history.url, /board_game_scene=2/);
  const ack = messages.find((message) => message.type === "presentation-ack");
  assert.equal(ack.requestId, "ok");
  assert.equal(ack.error, "");
});

test("invalid scene reports an error instead of successful transmission", async () => {
  const { context, state, messages } = createBoardContext();
  await context.handleBoardPresentation({
    campaignId: 1, action: "scene", sceneId: 999, requestId: "bad"
  });
  assert.equal(state.boardSceneId, 1);
  assert.match(messages[0].error, /não foi encontrada/);
});

test("sender displays confirmation and reports receiver errors", () => {
  const { context, status, messages, alerts } = createBoardContext();
  context.sendBoardPresentation("scene", { sceneId: 2 });
  assert.match(status.textContent, /Enviando/);
  context.acknowledgeBoardPresentation({ requestId: messages[0].requestId, error: "" });
  assert.match(status.textContent, /Cena exibida/);

  context.sendBoardPresentation("scene", { sceneId: 999 });
  context.acknowledgeBoardPresentation({
    requestId: messages[1].requestId, error: "Cena não encontrada"
  });
  assert.match(status.textContent, /Falha/);
  assert.match(alerts[0], /Cena não encontrada/);
});

test("video upload sends the file directly and enforces the 4 GB limit", async () => {
  const { context, alerts } = createBoardContext();
  const nodes = {
    boardVideoFile: { files: [{ name: "Cinemática.mp4", type: "video/mp4", size: 301 * 1024 * 1024 }] }
  };
  const uploads = [];
  context.testNodes = nodes;
  context.testUpload = (...args) => { uploads.push(args); };
  vm.runInContext(
    "$ = id => testNodes[id]; readBoardImage = async () => { throw Error('Base64 inesperado'); }; " +
    "api = async (...args) => testUpload(...args); loadAllData = async () => {}",
    context
  );
  await context.addSceneMedia(1, "video");
  assert.equal(uploads.length, 1);
  assert.match(uploads[0][0], /^\/api\/scene_media\/video\?/);
  assert.equal(new URL(uploads[0][0], "http://127.0.0.1").searchParams.get("title"), "Cinemática.mp4");
  assert.equal(uploads[0][2], nodes.boardVideoFile.files[0]);
  assert.equal(uploads[0][3], "video/mp4");
  assert.equal(alerts.length, 0);

  nodes.boardVideoFile.files[0].size = 4096 * 1024 * 1024;
  await context.addSceneMedia(1, "video");
  assert.equal(uploads.length, 2);

  nodes.boardVideoFile.files[0].size = 4096 * 1024 * 1024 + 1;
  await context.addSceneMedia(1, "video");
  assert.equal(uploads.length, 2);
  assert.match(alerts[0], /4096 MB/);
});

test("media upload derives the image title from its file name and rejects oversized names", async () => {
  const { context, alerts } = createBoardContext();
  const nodes = {
    boardImageFile: { files: [{ name: "Pista.jpeg", type: "image/jpeg", size: 10 }] }
  };
  const uploads = [];
  context.testNodes = nodes;
  context.testUpload = (...args) => { uploads.push(args); };
  vm.runInContext(
    "$ = id => testNodes[id]; readBoardImage = async () => 'data:image/jpeg;base64,AAAA'; " +
    "api = async (...args) => testUpload(...args); loadAllData = async () => {}",
    context
  );
  await context.addSceneMedia(1, "image");
  assert.equal(uploads[0][2].title, "Pista.jpeg");
  nodes.boardImageFile.files[0].name = "a".repeat(201);
  await context.addSceneMedia(1, "image");
  assert.equal(uploads.length, 1);
  assert.match(alerts[0], /nome do arquivo/);
});

test("media tabs reject files of the other kind", async () => {
  const { context, alerts } = createBoardContext();
  const nodes = {
    boardVideoFile: { files: [{ name: "imagem.png", type: "image/png", size: 10 }] },
    boardImageFile: { files: [{ name: "filme.mp4", type: "video/mp4", size: 10 }] }
  };
  context.testNodes = nodes;
  vm.runInContext("$ = id => testNodes[id]", context);
  await context.addSceneMedia(1, "video");
  assert.match(alerts[0], /Selecione um vídeo/);
  await context.addSceneMedia(1, "image");
  assert.match(alerts[1], /Selecione uma imagem/);
});

test("sound mixer plays independent tracks, preserves controls and cleans up on campaign changes", async () => {
  const { context, state, alerts } = createBoardContext();
  state.boardGameMode = false;
  state.campaign_sounds = [
    { id: 1, campaign_id: 1, title: "Chuva.mp3" },
    { id: 2, campaign_id: 1, title: "Música.ogg" }
  ];
  const players = [];
  context.Audio = class {
    constructor(src) {
      this.src = src;
      this.paused = true;
      this.volume = 1;
      this.loop = false;
      this.listeners = {};
      players.push(this);
    }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    async play() { this.paused = false; this.listeners.play(); }
    pause() { this.paused = true; this.listeners.pause(); }
    removeAttribute() { this.src = ""; }
    load() { this.loaded = true; }
  };
  context.esc = (value) => String(value);
  context.$ = () => null;
  await context.toggleBoardSound(1);
  await context.toggleBoardSound(2);
  context.setBoardSoundLoop(1, true);
  context.setBoardSoundVolume(1, 0.3);
  assert.equal(players.length, 2);
  assert.equal(players[0].src, "/api/campaign_sounds/1/audio");
  assert.equal(players[0].paused, false);
  assert.equal(players[1].paused, false);
  assert.equal(players[0].loop, true);
  assert.equal(players[0].volume, 0.3);
  assert.equal(players[1].volume, 1);
  assert.match(context.renderBoardSoundPanel(), /Pausar/);
  await context.toggleBoardSound(1);
  assert.equal(players[0].paused, true);
  assert.equal(players[1].paused, false);
  state.boardSceneId = 2;
  context.syncBoardSounds();
  assert.equal(players[1].paused, false);
  state.activeCampaignId = 2;
  context.syncBoardSounds();
  assert.equal(players[1].paused, true);
  assert.equal(players[1].src, "");
  assert.equal(players[1].loaded, true);
  assert.equal(alerts.length, 0);
});

test("sound uploads use canonical MIME and report playback and upload failures", async () => {
  const { context, state, alerts } = createBoardContext();
  state.boardGameMode = false;
  state.campaign_sounds = [{ id: 1, campaign_id: 1, title: "Som.wav" }];
  const file = { name: "Som.wav", type: "", size: 12 };
  const writes = [];
  context.testNodes = { boardSoundFile: { files: [file] } };
  context.testWrite = (...args) => { writes.push(args); };
  context.Audio = class {
    constructor() { this.paused = true; }
    addEventListener() {}
    async play() { throw new Error("bloqueado"); }
  };
  vm.runInContext(
    "$ = id => testNodes[id]; api = async (...args) => testWrite(...args); loadAllData = async () => {}",
    context
  );
  await context.addCampaignSound();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][2], file);
  assert.equal(writes[0][3], "audio/wav");
  assert.equal(new URL(writes[0][0], "http://127.0.0.1").searchParams.get("campaign_id"), "1");
  file.size = 4 * 1024 * 1024 * 1024 + 1;
  await context.addCampaignSound();
  assert.equal(writes.length, 1);
  assert.match(alerts[0], /4 GB/);
  await context.toggleBoardSound(1);
  assert.match(alerts[1], /bloqueado/);
});

test("game presentation uses the streaming URL while preserving old videos", async () => {
  const { context, messages } = createBoardContext();
  const elements = [];
  context.document = {
    getElementById: () => null,
    body: { appendChild() {} },
    createElement(tag) {
      const element = {
        tag, appendChild() {}, remove() {}, addEventListener() {},
        async play() {}
      };
      elements.push(element);
      return element;
    }
  };
  for (const media of [
    { scene_id: 1, kind: "video", data_url: "", video_url: "/api/scene_media/4/video" },
    { scene_id: 1, kind: "video", data_url: "data:video/mp4;base64,AAAA" }
  ]) {
    context.testMedia = media;
    vm.runInContext("api = async () => testMedia", context);
    await context.handleBoardPresentation({
      campaignId: 1, action: "media", mediaId: 4, requestId: "media"
    });

    const video = elements.filter((element) => element.tag === "video").at(-1);
    assert.equal(video.src, media.video_url || media.data_url);
    assert.equal(messages.at(-1).error, "");
  }
});

test("video controls change the game video and report state, including loop and completion", async () => {
  const { context, messages } = createBoardContext();
  let overlay = null;
  let video = null;
  context.document = {
    getElementById(id) { return id === "boardPresentation" ? overlay : null; },
    body: { appendChild(element) { overlay = element; } },
    createElement(tag) {
      const listeners = {};
      const element = {
        tag, paused: true, loop: false, volume: 1,
        appendChild() {}, querySelector() { return null; },
        remove() { if (overlay === element) overlay = null; },
        addEventListener(event, callback) { listeners[event] = callback; },
        emit(event) { listeners[event]?.(); },
        async play() { this.paused = false; this.emit("play"); },
        pause() { this.paused = true; this.emit("pause"); }
      };
      if (tag === "video") video = element;
      return element;
    }
  };
  vm.runInContext(
    "api = async () => ({ id: 4, scene_id: 1, kind: 'video', video_url: '/video' })",
    context
  );
  await context.handleBoardPresentation({
    campaignId: 1, action: "media", mediaId: 4, requestId: "media"
  });
  assert.equal(video.paused, false);

  for (const [command, value] of [["pause", null], ["volume", 0.35], ["loop", true], ["play", null]]) {
    await context.handleBoardPresentation({
      campaignId: 1, action: "video-control", mediaId: 4, command, value, requestId: command
    });
    const ack = messages.findLast((message) => message.requestId === command);
    assert.equal(ack.error, "");
  }
  assert.equal(video.paused, false);
  assert.equal(video.volume, 0.35);
  assert.equal(video.loop, true);
  assert.equal(messages.findLast((message) => message.type === "presentation-video-state").video.loop, true);
  video.emit("ended");
  assert.notEqual(overlay, null);

  await context.handleBoardPresentation({
    campaignId: 1, action: "video-control", mediaId: 4, command: "loop", value: false, requestId: "unloop"
  });
  video.emit("ended");
  assert.equal(overlay, null);
  assert.equal(messages.findLast((message) => message.type === "presentation-video-state").video, null);
  await context.handleBoardPresentation({
    campaignId: 1, action: "video-control", mediaId: 4, command: "pause", requestId: "expired"
  });
  assert.match(messages.findLast((message) => message.requestId === "expired").error, /não está mais ativo/);
});

test("downloads use the streaming URL or legacy data with the appropriate extension", async () => {
  const { context } = createBoardContext();
  const downloads = [];
  context.document = {
    body: { appendChild() {} },
    createElement() {
      return { click() { downloads.push({ href: this.href, name: this.download }); }, remove() {} };
    }
  };
  for (const media of [
    { title: "Cena 1", video_mime: "video/mp4", video_url: "/api/scene_media/4/video", data_url: "" },
    { title: "Imagem", video_mime: "", data_url: "data:image/png;base64,AAAA" },
    { title: "Pista.jpeg", video_mime: "", data_url: "data:image/jpeg;base64,AAAA" },
    { title: "Antigo", video_mime: "", data_url: "data:video/webm;base64,AAAA" }
  ]) {
    context.testMedia = media;
    vm.runInContext("api = async () => testMedia", context);
    await context.downloadSceneMedia(4);
  }
  assert.deepEqual(downloads, [
    { href: "/api/scene_media/4/video", name: "Cena 1.mp4" },
    { href: "data:image/png;base64,AAAA", name: "Imagem.png" },
    { href: "data:image/jpeg;base64,AAAA", name: "Pista.jpeg" },
    { href: "data:video/webm;base64,AAAA", name: "Antigo.webm" }
  ]);
});

test("master receives video state and sends commands only for the active campaign", () => {
  const { context, state, messages } = createBoardContext();
  state.boardGameMode = false;
  state.scene_media = [{ id: 4, title: "Filme" }];
  const controls = { innerHTML: "" };
  context.testControls = controls;
  vm.runInContext("$ = id => id === 'boardVideoControls' ? testControls : null; esc = value => String(value)", context);
  context.updateBoardVideoPlayback({
    campaignId: 2, video: { mediaId: 4, paused: false, loop: false, volume: 1 }
  });
  assert.equal(state.boardVideoPlayback, undefined);
  context.updateBoardVideoPlayback({
    campaignId: 1, video: { mediaId: 4, paused: false, loop: false, volume: 0.5 }
  });
  assert.match(controls.innerHTML, /Pausar/);
  assert.match(controls.innerHTML, /50%/);
  context.controlBoardVideo("volume", 0.25);
  const request = messages.at(-1);
  assert.equal(request.action, "video-control");
  assert.equal(request.mediaId, 4);
  assert.equal(request.value, 0.25);
  context.acknowledgeBoardPresentation({ requestId: request.requestId, error: "" });
  context.updateBoardVideoPlayback({ campaignId: 1, video: null });
  assert.match(controls.innerHTML, /Nenhum vídeo ativo/);
});

test("autoplay denial starts the video muted and allows sound to be enabled", async () => {
  const { context, messages } = createBoardContext();
  let overlay = null;
  let video = null;
  let blocked = true;
  context.document = {
    getElementById: () => overlay,
    body: { appendChild(element) { overlay = element; } },
    createElement(tag) {
      const listeners = {};
      const children = [];
      const element = {
        tag, paused: true, loop: false, volume: 1, muted: false,
        appendChild(child) { children.push(child); },
        querySelector(selector) {
          return children.find((child) => selector === ".board-video-unlock" &&
            child.className === "board-video-unlock" && !child.removed) || null;
        },
        remove() { this.removed = true; if (overlay === this) overlay = null; },
        addEventListener(event, callback) { listeners[event] = callback; },
        async play() {
          if (blocked && !this.muted) {
            const error = new Error("The play method is not allowed");
            error.name = "NotAllowedError";
            throw error;
          }
          this.paused = false;
          listeners.play?.();
        },
        pause() { this.paused = true; listeners.pause?.(); }
      };
      if (tag === "video") video = element;
      return element;
    }
  };
  vm.runInContext(
    "api = async () => ({ id: 4, scene_id: 1, kind: 'video', video_url: '/video' })",
    context
  );
  await context.handleBoardPresentation({
    campaignId: 1, action: "media", mediaId: 4, requestId: "media"
  });
  let notice = messages.findLast((message) => message.type === "presentation-video-state");
  assert.equal(notice.video.needsUserGesture, true);
  assert.equal(video.paused, false);
  assert.equal(video.muted, true);
  const button = overlay.querySelector(".board-video-unlock");
  assert.equal(button.textContent, "Ativar som");

  await context.handleBoardPresentation({
    campaignId: 1, action: "video-control", mediaId: 4, command: "pause", requestId: "pause-muted"
  });
  notice = messages.findLast((message) => message.type === "presentation-video-state");
  assert.equal(notice.video.paused, true);
  assert.equal(notice.video.playbackBlocked, false);
  assert.equal(button.textContent, "Ativar som");

  video.paused = true;
  video.muted = false;
  await context.handleBoardPresentation({
    campaignId: 1, action: "video-control", mediaId: 4, command: "play", requestId: "retry"
  });
  const ack = messages.findLast((message) => message.requestId === "retry");
  assert.equal(ack.error, "");
  assert.equal(video.paused, false);
  assert.equal(video.muted, true);
  assert.equal(overlay.querySelector(".board-video-unlock"), button);

  blocked = false;
  await button.onclick();
  assert.equal(video.paused, false);
  assert.equal(video.muted, false);
  assert.equal(overlay.querySelector(".board-video-unlock"), null);
  notice = messages.findLast((message) => message.type === "presentation-video-state");
  assert.equal(notice.video.needsUserGesture, false);
});

test("when the browser blocks even muted autoplay it offers manual playback", async () => {
  const { context, messages } = createBoardContext();
  let overlay = null;
  let blocked = true;
  context.document = {
    getElementById: () => overlay,
    body: { appendChild(element) { overlay = element; } },
    createElement(tag) {
      const children = [];
      const listeners = {};
      return {
        tag, paused: true, muted: false, loop: false, volume: 1,
        appendChild(child) { children.push(child); },
        querySelector(selector) {
          return children.find((child) => selector === ".board-video-unlock" &&
            child.className === "board-video-unlock" && !child.removed) || null;
        },
        remove() { this.removed = true; if (overlay === this) overlay = null; },
        addEventListener(event, callback) { listeners[event] = callback; },
        async play() {
          if (blocked) {
            const error = new Error("Bloqueado");
            error.name = "NotAllowedError";
            throw error;
          }
          this.paused = false;
          listeners.play?.();
        }
      };
    }
  };
  vm.runInContext(
    "api = async () => ({ id: 4, scene_id: 1, kind: 'video', video_url: '/video' })",
    context
  );
  await context.handleBoardPresentation({
    campaignId: 1, action: "media", mediaId: 4, requestId: "blocked"
  });
  assert.equal(messages.findLast((message) => message.type === "presentation-video-state").video.paused, true);
  const button = overlay.querySelector(".board-video-unlock");
  assert.equal(button.textContent, "Reproduzir vídeo");
  blocked = false;
  await button.onclick();
  assert.equal(messages.findLast((message) => message.type === "presentation-video-state").video.needsUserGesture, false);
});

test("autoplay-blocked response shows a Portuguese instruction without an alert", () => {
  const { context, status, messages, alerts } = createBoardContext();
  context.sendBoardPresentation("video-control", { command: "play", mediaId: 4 });
  context.acknowledgeBoardPresentation({
    requestId: messages[0].requestId,
    errorCode: "autoplay-blocked",
    error: "Clique em “Reproduzir com som” na janela de jogo."
  });
  assert.match(status.textContent, /janela de jogo/);
  assert.equal(alerts.length, 0);
});

test("master panel displays and clears the browser authorization notice", () => {
  const { context, state } = createBoardContext();
  state.boardGameMode = false;
  state.scene_media = [{ id: 4, title: "Filme" }];
  const controls = { innerHTML: "" };
  const status = { textContent: "" };
  context.testNodes = { boardVideoControls: controls, boardVideoPresentationStatus: status };
  vm.runInContext("$ = id => testNodes[id] || null; esc = value => String(value)", context);
  const video = { mediaId: 4, paused: false, loop: false, volume: 1, needsUserGesture: true };
  context.updateBoardVideoPlayback({ campaignId: 1, video });
  assert.match(controls.innerHTML, /Ativar som/);
  assert.match(status.textContent, /janela de jogo/);
  context.updateBoardVideoPlayback({
    campaignId: 1, video: { ...video, paused: false, needsUserGesture: false }
  });
  assert.doesNotMatch(controls.innerHTML, /Ativar som/);
  assert.match(status.textContent, /liberada/);
});
