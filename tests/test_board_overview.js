const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function createOverview() {
  const listeners = new Map();
  const stage = { style: {}, getBoundingClientRect: () => ({ left: 140, top: 60 }) };
  const classes = new Set();
  const scroll = {
    style: {},
    classList: { add: (value) => classes.add(value), remove: (value) => classes.delete(value) },
    querySelector: () => stage,
    setPointerCapture() {},
    addEventListener() {},
    removeEventListener() {}
  };
  const main = { innerHTML: "" };
  const state = {
    activeCampaignId: 1,
    boardOverviewOffsets: {},
    scenes: [
      { id: 1, campaign_id: 1, position: 0, flow_x: 60, flow_y: 60, title: "Cena 1" },
      { id: 2, campaign_id: 1, position: 1, flow_x: 400, flow_y: 60, title: "Cena 2" }
    ],
    scene_links: [{ id: 1, campaign_id: 1, from_scene_id: 1, to_scene_id: 2 }],
    campaign_sounds: [],
    boardSceneHistory: [],
    boardDice: { attribute: 6, skill: 6, target: 0 },
    board_tokens: [],
    viewMode: "board"
  };
  const writes = [];
  const context = vm.createContext({
    state, URL, URLSearchParams, Math,
    document: {
      addEventListener(name, callback) { listeners.set(name, callback); },
      removeEventListener(name) { listeners.delete(name); }
    },
    window: { addEventListener() {} },
    $: () => main,
    esc: (value) => String(value),
    api: async (...args) => { writes.push(args); }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "web", "js", "board.js"), "utf8"), context);
  return { context, state, stage, scroll, main, listeners, classes, writes };
}

test("dragging the background moves the grid and scenes and survives a re-render", () => {
  const { context, state, stage, scroll, main, listeners, classes } = createOverview();
  let prevented = false;
  context.startBoardOverviewPan({
    button: 0, pointerId: 1, clientX: 100, clientY: 100, currentTarget: scroll,
    target: { closest: () => null }, preventDefault() { prevented = true; }
  });
  assert.equal(prevented, true);
  assert.equal(classes.has("panning"), true);
  listeners.get("pointermove")({ pointerId: 2, clientX: 500, clientY: 500 });
  assert.equal(stage.style.transform, undefined);
  listeners.get("pointermove")({ pointerId: 1, clientX: 180, clientY: 60 });
  assert.equal(stage.style.transform, "translate(80px, -40px)");
  assert.equal(scroll.style.backgroundPosition, "80px -40px");
  assert.equal(state.scenes[0].flow_x, 60);
  listeners.get("pointercancel")({ pointerId: 1 });
  assert.equal(classes.has("panning"), false);
  assert.equal(listeners.size, 0);
  context.renderCampaignBoard();
  assert.match(main.innerHTML, /background-position:80px -40px/);
  assert.match(main.innerHTML, /transform:translate\(80px, -40px\)/);
  assert.match(main.innerHTML, /board-overview-link/);
});

test("scene interaction does not start panning and dragging uses translated coordinates", async () => {
  const { context, state, stage, scroll, listeners, writes } = createOverview();
  context.startBoardOverviewPan({
    button: 0, pointerId: 1, currentTarget: scroll,
    target: { closest: () => ({}) }, preventDefault() { throw Error("not background"); }
  });
  assert.equal(listeners.size, 0);
  const node = {
    parentElement: stage, style: {},
    getBoundingClientRect: () => ({ left: 200, top: 120 })
  };
  context.startSceneNodeDrag({
    button: 0, currentTarget: node, target: { closest: () => null },
    clientX: 210, clientY: 130
  }, 1);
  listeners.get("pointermove")({ clientX: 290, clientY: 170, movementX: 80, movementY: 40 });
  vm.runInContext("renderBoardWorkspace = () => {}", context);
  await context.stopBoardElement();
  assert.equal(state.scenes[0].flow_x, 140);
  assert.equal(state.scenes[0].flow_y, 100);
  assert.equal(writes[0][0], "/api/scenes/1");
  assert.equal(writes[0][2].flow_x, 140);
});

test("keyboard navigation moves only the focused overview background", () => {
  const { context, state, stage, scroll } = createOverview();
  let prevented = false;
  context.moveBoardOverviewWithKeyboard({
    key: "ArrowRight", target: scroll, currentTarget: scroll,
    preventDefault() { prevented = true; }
  });
  assert.equal(prevented, true);
  assert.equal(stage.style.transform, "translate(-50px, 0px)");
  context.moveBoardOverviewWithKeyboard({
    key: "ArrowLeft", target: {}, currentTarget: scroll,
    preventDefault() { throw Error("child input"); }
  });
  assert.equal(state.boardOverviewOffsets[1].x, -50);
});

test("toolbar tabs switch visible controls without rerendering the map", () => {
  const { context, state } = createOverview();
  const buttons = ["map", "tools", "video", "image", "grid", "dice"].map((name) => ({
    dataset: { boardToolbarTab: name },
    setAttribute(_name, value) { this.pressed = value; }
  }));
  const panels = ["map", "tools", "video", "image", "grid", "dice"].map((name) => ({
    dataset: { boardToolbarPanel: name }, hidden: false
  }));
  context.document.querySelector = () => ({
    querySelectorAll: (selector) => selector.includes("tab") ? buttons : panels
  });
  context.setBoardToolbarTab("grid");
  assert.equal(state.boardToolbarTab, "grid");
  assert.deepEqual(buttons.map((button) => button.pressed), ["false", "false", "false", "false", "true", "false"]);
  assert.deepEqual(panels.map((panel) => panel.hidden), [true, true, true, true, false, true]);
  context.setBoardToolbarTab("dice");
  assert.equal(state.boardToolbarTab, "dice");
  assert.equal(panels[5].hidden, false);
  assert.equal(panels[4].hidden, true);
  context.testVideoQuery = () => {};
  vm.runInContext("requestBoardVideoState = () => testVideoQuery()", context);
  for (const [index, tab] of ["map", "tools", "video", "image", "grid", "dice"].entries()) {
    if (state.boardToolbarTab !== tab) context.setBoardToolbarTab(tab);
    assert.equal(panels[index].hidden, false);
    context.setBoardToolbarTab(tab);
    assert.equal(state.boardToolbarTab, null);
    assert.equal(panels.every((panel) => panel.hidden), true);
    assert.equal(buttons.every((button) => button.pressed === "false"), true);
  }
  context.setBoardToolbarTab("dice");
  assert.equal(panels[5].hidden, false);
  assert.equal(buttons[5].pressed, "true");
});

test("video toolbar tab requests the current playback state", () => {
  const { context, state } = createOverview();
  let requests = 0;
  context.testRequest = () => { requests += 1; };
  context.document.querySelector = () => ({ querySelectorAll: () => [] });
  vm.runInContext("requestBoardVideoState = () => testRequest()", context);
  context.setBoardToolbarTab("video");
  context.setBoardToolbarTab("video");
  assert.equal(requests, 1);
  context.setBoardToolbarTab("video");
  context.setBoardToolbarTab("image");
  assert.equal(state.boardToolbarTab, "image");
  assert.equal(requests, 2);
});

test("scene advancement follows links, offers branches, and falls back to scene order", () => {
  const { context, state } = createOverview();
  state.scenes.push(
    { id: 3, campaign_id: 1, position: 2, title: "Cena 3" },
    { id: 4, campaign_id: 2, position: 0, title: "Outra campanha" }
  );
  state.scene_links.push(
    { id: 2, campaign_id: 1, from_scene_id: 1, to_scene_id: 3, label: "Alternativa" },
    { id: 3, campaign_id: 2, from_scene_id: 1, to_scene_id: 4 }
  );
  assert.deepEqual(Array.from(context.getNextBoardScenes(1), (entry) => entry.scene.id), [2, 3]);
  assert.deepEqual(Array.from(context.getNextBoardScenes(2), (entry) => entry.scene.id), [3]);
  assert.equal(context.getNextBoardScenes(3).length, 0);
  state.scene_links = [{ campaign_id: 1, from_scene_id: 1, to_scene_id: 4 }];
  assert.equal(context.getNextBoardScenes(1).length, 0);
});

test("previous scenes respect the visited path, incoming branches and scene order", () => {
  const { context, state } = createOverview();
  state.scenes.push(
    { id: 3, campaign_id: 1, position: 2, title: "Cena 3" },
    { id: 4, campaign_id: 2, position: 0, title: "Outra campanha" }
  );
  state.scene_links.push(
    { campaign_id: 1, from_scene_id: 1, to_scene_id: 3, label: "A" },
    { campaign_id: 1, from_scene_id: 2, to_scene_id: 3, label: "B" },
    { campaign_id: 2, from_scene_id: 4, to_scene_id: 3 }
  );
  assert.deepEqual(Array.from(context.getPreviousBoardScenes(3), (entry) => entry.scene.id), [1, 2]);
  state.boardSceneHistory = [2];
  assert.deepEqual(Array.from(context.getPreviousBoardScenes(3), (entry) => entry.scene.id), [2]);
  state.boardSceneHistory = [];
  state.scene_links = [];
  assert.deepEqual(Array.from(context.getPreviousBoardScenes(3), (entry) => entry.scene.id), [2]);
  assert.equal(context.getPreviousBoardScenes(1).length, 0);
});

test("video and image panels render only their own files and upload formats", () => {
  const { context, state, main } = createOverview();
  Object.assign(state, {
    boardSceneAssets: {}, board_markers: [], npcs: [], pois: [], items: [],
    boardToolbarTab: "video", boardPresentationStatus: "", boardContextMenu: null,
    scene_media: [
      { id: 1, scene_id: 1, kind: "video", title: "Filme.mp4" },
      { id: 2, scene_id: 1, kind: "image", title: "Pista.png" }
    ]
  });
  const scroll = { dataset: {} };
  main.querySelector = (selector) => selector === ".board-map-scroll" ? scroll : { offsetWidth: 0, offsetHeight: 0 };
  context.getCampaignAgents = () => [];
  vm.runInContext(
    "fitBoardMapImage = () => {}; centerBoardMapViewport = () => {}",
    context
  );

  context.renderSceneBoard(state.scenes[0]);
  assert.match(main.innerHTML, /data-board-toolbar-tab="tools"/);
  assert.match(main.innerHTML, /data-board-toolbar-tab="dice"/);
  assert.match(main.innerHTML, /id="boardEntitySelect"/);
  assert.match(main.innerHTML, /id="boardMarkerSelect"/);
  assert.match(main.innerHTML, /id="boardAttrDie"/);
  assert.doesNotMatch(main.innerHTML, /board-add-panel|board-dice-panel|board-panel-reveal/);
  assert.doesNotMatch(main.innerHTML, /Transmitir cena|Apresentar cena/);

  state.boardDice = { attribute: 8, skill: 10, target: 12 };
  context.renderSceneBoard(state.scenes[0]);
  assert.match(main.innerHTML, /value="8" selected>d8/);
  assert.match(main.innerHTML, /value="10" selected>d10/);
  assert.match(main.innerHTML, /id="boardTargetDt"[^>]*value="12"/);

  const video = context.renderBoardMediaPanel(1, "video", state.scene_media);
  const image = context.renderBoardMediaPanel(1, "image", state.scene_media);
  assert.match(video, /Filme\.mp4/);
  assert.doesNotMatch(video, /Pista\.png/);
  assert.match(video, /accept="video\/mp4,video\/webm"/);
  assert.match(video, /id="boardVideoControls"/);
  assert.match(image, /Pista\.png/);
  assert.doesNotMatch(image, /Filme\.mp4/);
  assert.match(image, /accept="image\/png,image\/jpeg,image\/webp"/);
  assert.doesNotMatch(image, /id="boardVideoControls"/);
});
