(() => {
  'use strict';

  const svgNS = 'http://www.w3.org/2000/svg';
  const canvas = document.getElementById('circuit-canvas');
  const wireLayer = document.getElementById('wire-layer');
  const componentLayer = document.getElementById('component-layer');
  const connectionLayer = document.getElementById('connection-layer');
  const ghostLayer = document.getElementById('ghost-layer');
  const toast = document.getElementById('toast');
  const state = { components: [], wires: [], selected: null, tool: 'select', pendingTerminal: null, wireTarget: null, nextId: 1, dragging: null, panning: null };
  const wireRoutes = new Map();
  let wireRouteSignature = '';
  const camera = { x: 0, y: 0, width: 1000, height: 650 };
  let spacePressed = false;
  let latestSimulation = null;
  let hasValidSimulation = false;
  const definitions = {
    battery: { name: 'DC source', label: 'V1', value: 9, unit: 'V', valueName: 'Voltage', terminals: 56 },
    resistor: { name: 'Resistor', label: 'R1', value: 220, unit: 'Ω', valueName: 'Resistance', terminals: 56 },
    lamp: { name: 'Lamp', label: 'L1', value: 100, unit: 'Ω', valueName: 'Resistance', terminals: 50 },
    switch: { name: 'Switch', label: 'S1', value: null, unit: '', valueName: '', terminals: 56 },
    ground: { name: 'Ground', label: 'GND', value: null, unit: '', valueName: '', terminals: 0 }
  };
  let toastTimer;

  const byId = (id) => document.getElementById(id);
  const makeSvg = (name, attrs = {}) => {
    const element = document.createElementNS(svgNS, name);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    return element;
  };
  const terminalId = (component, side) => `${component.id}:${side}`;
  const componentById = (id) => state.components.find((component) => component.id === id);
  const terminalSides = (component) => component.type === 'ground' ? ['a'] : ['a', 'b'];

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
  }

  function addComponent(type, x, y, rotation = 0, overrides = {}) {
    const definition = definitions[type];
    const component = {
      id: `c${state.nextId++}`, type, x, y, rotation,
      label: overrides.label || `${definition.label}${state.components.filter((item) => item.type === type).length + 1}`,
      value: overrides.value ?? definition.value,
      closed: overrides.closed ?? true
    };
    state.components.push(component);
    selectComponent(component.id);
    render();
    return component;
  }

  function addWire(from, to) {
    if (from === to) {
      showToast('Choose a different terminal for the other end.');
      return;
    }
    if (state.wires.some((wire) => (wire.from === from && wire.to === to) || (wire.from === to && wire.to === from))) {
      showToast('Those terminals are already connected.');
      return;
    }
    state.wires.push({ id: `w${state.nextId++}`, from, to });
    state.pendingTerminal = null;
    state.selected = null;
    refresh();
    updateInspector();
    setTool('select');
    invalidateSimulation();
  }

  function getTerminalPosition(id) {
    const [componentId, side] = id.split(':');
    const component = componentById(componentId);
    if (!component) return null;
    const radians = component.rotation * Math.PI / 180;
    const direction = component.type === 'ground'
      ? { x: 0, y: -1 }
      : { x: side === 'a' ? -1 : 1, y: 0 };
    return {
      x: component.x + definitions[component.type].terminals * (direction.x * Math.cos(radians) - direction.y * Math.sin(radians)),
      y: component.y + definitions[component.type].terminals * (direction.x * Math.sin(radians) + direction.y * Math.cos(radians))
    };
  }

  function addComponentSymbol(group, component) {
    const label = makeSvg('text', { x: 0, y: 29, class: 'component-label' });
    label.textContent = component.label;
    const value = makeSvg('text', { x: 0, y: 43, class: 'component-value' });
    if (component.type === 'battery') value.textContent = `${formatNumber(component.value)} V`;
    if (component.type === 'resistor' || component.type === 'lamp') value.textContent = `${formatNumber(component.value)} Ω`;
    if (component.type === 'switch') value.textContent = component.closed ? 'closed' : 'open';
    const symbol = makeSvg('g', { class: `component-symbol${component.type === 'lamp' ? ' accent' : ''}` });

    if (component.type === 'battery') {
      symbol.append(makeSvg('line', { x1: -56, y1: 0, x2: -10, y2: 0 }));
      symbol.append(makeSvg('line', { x1: 10, y1: 0, x2: 56, y2: 0 }));
      symbol.append(makeSvg('line', { x1: -5, y1: -13, x2: -5, y2: 13 }));
      symbol.append(makeSvg('line', { x1: 5, y1: -21, x2: 5, y2: 21 }));
      const minus = makeSvg('text', { x: -28, y: -10, fill: '#9eabb5', stroke: 'none', 'font-size': 10, 'text-anchor': 'middle' });
      minus.textContent = '−';
      const plus = makeSvg('text', { x: 28, y: -10, fill: '#9eabb5', stroke: 'none', 'font-size': 10, 'text-anchor': 'middle' });
      plus.textContent = '+';
      symbol.append(minus, plus);
    } else if (component.type === 'resistor') {
      symbol.append(makeSvg('line', { x1: -56, y1: 0, x2: -35, y2: 0 }));
      symbol.append(makeSvg('path', { d: 'M -35 0 L -28 -10 L -19 10 L -10 -10 L -1 10 L 8 -10 L 17 10 L 26 -10 L 35 0' }));
      symbol.append(makeSvg('line', { x1: 35, y1: 0, x2: 56, y2: 0 }));
    } else if (component.type === 'lamp') {
      symbol.append(makeSvg('line', { x1: -50, y1: 0, x2: -20, y2: 0 }));
      symbol.append(makeSvg('circle', { cx: 0, cy: 0, r: 20 }));
      symbol.append(makeSvg('line', { x1: 20, y1: 0, x2: 50, y2: 0 }));
      symbol.append(makeSvg('line', { x1: -8, y1: -8, x2: 8, y2: 8 }));
      symbol.append(makeSvg('line', { x1: -8, y1: 8, x2: 8, y2: -8 }));
    } else if (component.type === 'ground') {
      symbol.append(
        makeSvg('line', { x1: 0, y1: 0, x2: 0, y2: 8 }),
        makeSvg('line', { x1: -13, y1: 8, x2: 13, y2: 8 }),
        makeSvg('line', { x1: -8, y1: 14, x2: 8, y2: 14 }),
        makeSvg('line', { x1: -3, y1: 20, x2: 3, y2: 20 })
      );
    } else {
      symbol.append(makeSvg('line', { x1: -56, y1: 0, x2: -10, y2: 0 }));
      symbol.append(makeSvg('line', { x1: 10, y1: 0, x2: 56, y2: 0 }));
      symbol.append(makeSvg('circle', { cx: -10, cy: 0, r: 2.4, fill: '#65e2bd' }));
      symbol.append(makeSvg('circle', { cx: 10, cy: 0, r: 2.4, fill: '#65e2bd' }));
      symbol.append(makeSvg('line', {
        x1: -10, y1: 0, x2: component.closed ? 10 : 7, y2: component.closed ? 0 : -14,
        class: 'switch-arm'
      }));
    }

    group.append(symbol, label, value);
    if (component.type === 'switch') symbol.style.cursor = 'pointer';
  }

  function renderComponents() {
    componentLayer.replaceChildren();
    connectionLayer.replaceChildren();
    const connectedTerminals = new Set(state.wires.flatMap((wire) => [wire.from, wire.to]));
    for (const component of state.components) {
      const group = makeSvg('g', {
        class: `component${state.selected === component.id ? ' selected' : ''}`,
        transform: `translate(${component.x} ${component.y}) rotate(${component.rotation})`,
        'data-id': component.id
      });
      const outline = makeSvg('rect', {
        class: 'selection-outline', x: -67, y: -27, width: 134, height: 59, rx: 5,
        fill: 'none', stroke: 'transparent', 'stroke-width': 1.2
      });
      group.append(outline);
      addComponentSymbol(group, component);
      group.addEventListener('pointerdown', onComponentPointerDown);
      group.addEventListener('click', (event) => {
        if (state.tool === 'wire') return;
        event.stopPropagation();
        selectComponent(component.id);
      });
      group.addEventListener('dblclick', (event) => {
        if (component.type !== 'switch') return;
        event.stopPropagation();
        component.closed = !component.closed;
        render();
        updateInspector();
        invalidateSimulation();
      });
      componentLayer.append(group);
      for (const side of terminalSides(component)) {
        const point = getTerminalPosition(terminalId(component, side));
        const terminal = makeSvg('circle', {
          cx: point.x, cy: point.y, r: state.tool === 'wire' ? 7 : 5.2,
          class: `terminal${connectedTerminals.has(terminalId(component, side)) ? ' connected' : ''}${state.pendingTerminal === terminalId(component, side) ? ' pending' : ''}`,
          'data-terminal': terminalId(component, side)
        });
        terminal.addEventListener('click', onTerminalClick);
        connectionLayer.append(terminal);
      }
    }
  }

  function routePath(start, end, lane = 0) {
    const midpoint = (start.x + end.x) / 2;
    const offsetLimit = Math.abs(end.x - start.x) / 2;
    const offset = Math.max(-offsetLimit, Math.min(offsetLimit, lane * 16));
    const bendX = Math.round((midpoint + offset) / 12) * 12;
    return `M ${start.x} ${start.y} H ${bendX} V ${end.y} H ${end.x}`;
  }

  function createRoutingGrid(terminals) {
    const obstacles = state.components.map((component) => {
      const vertical = Math.abs(component.rotation % 180) === 90;
      const halfWidth = component.type === 'ground' ? 30 : vertical ? 48 : 72;
      const halfHeight = component.type === 'ground' ? 24 : vertical ? 72 : 48;
      return {
        id: component.id,
        left: component.x - halfWidth, right: component.x + halfWidth,
        top: component.type === 'ground' ? component.y : component.y - halfHeight,
        bottom: component.y + halfHeight
      };
    });
    const minX = Math.min(...obstacles.map((item) => item.left), ...terminals.map((point) => point.x)) - 48;
    const maxX = Math.max(...obstacles.map((item) => item.right), ...terminals.map((point) => point.x)) + 48;
    const minY = Math.min(...obstacles.map((item) => item.top), ...terminals.map((point) => point.y)) - 48;
    const maxY = Math.max(...obstacles.map((item) => item.bottom), ...terminals.map((point) => point.y)) + 48;
    const blocked = new Set();
    for (const obstacle of obstacles) {
      for (let x = Math.ceil(obstacle.left / 12); x <= Math.floor(obstacle.right / 12); x++) {
        for (let y = Math.ceil(obstacle.top / 12); y <= Math.floor(obstacle.bottom / 12); y++) {
          blocked.add(`${x},${y}`);
        }
      }
    }
    return {
      blocked,
      obstacles,
      minX: Math.floor(minX / 12), maxX: Math.ceil(maxX / 12),
      minY: Math.floor(minY / 12), maxY: Math.ceil(maxY / 12)
    };
  }

  function terminalRoutePoints(id, offset = 0) {
    const component = componentById(id.split(':')[0]);
    const terminal = getTerminalPosition(id);
    const radians = component.rotation * Math.PI / 180;
    const localDirection = component.type === 'ground'
      ? { x: 0, y: -1 }
      : { x: id.endsWith(':a') ? -1 : 1, y: 0 };
    const dx = Math.round(localDirection.x * Math.cos(radians) - localDirection.y * Math.sin(radians));
    const dy = Math.round(localDirection.x * Math.sin(radians) + localDirection.y * Math.cos(radians));
    const lead = { x: terminal.x + dx * 12, y: terminal.y + dy * 12 };
    const anchor = {
      x: Math.round(lead.x / 12) * 12 + (dx ? 0 : offset),
      y: Math.round(lead.y / 12) * 12 + (dy ? 0 : offset)
    };
    const align = dx ? { x: lead.x, y: anchor.y } : { x: anchor.x, y: lead.y };
    return { terminal, lead, align, anchor, componentId: component.id };
  }

  function chooseTerminalRoutePoints(id, grid) {
    const offsets = [0, -12, 12, -24, 24, -36, 36, -48, 48];
    let best = null;
    let bestCost = Infinity;
    for (const offset of offsets) {
      const points = terminalRoutePoints(id, offset);
      const key = `${Math.round(points.anchor.x / 12)},${Math.round(points.anchor.y / 12)}`;
      if (grid.blocked.has(key)) continue;
      const fixed = [points.lead, points.align, points.anchor];
      let blocked = false;
      const cost = Math.abs(offset);
      for (let index = 1; index < fixed.length; index++) {
        const start = fixed[index - 1];
        const end = fixed[index];
        for (const obstacle of grid.obstacles) {
          if (obstacle.id === points.componentId) continue;
          if (start.y === end.y && start.y >= obstacle.top && start.y <= obstacle.bottom
              && Math.max(Math.min(start.x, end.x), obstacle.left) < Math.min(Math.max(start.x, end.x), obstacle.right)) blocked = true;
          if (start.x === end.x && start.x >= obstacle.left && start.x <= obstacle.right
              && Math.max(Math.min(start.y, end.y), obstacle.top) < Math.min(Math.max(start.y, end.y), obstacle.bottom)) blocked = true;
        }
      }
      if (!blocked && cost < bestCost) {
        best = points;
        bestCost = cost;
      }
    }
    return best || terminalRoutePoints(id);
  }

  function findGridRoute(start, end, grid) {
    const startX = Math.round(start.x / 12);
    const startY = Math.round(start.y / 12);
    const endX = Math.round(end.x / 12);
    const endY = Math.round(end.y / 12);
    const startKey = `${startX},${startY}`;
    const endKey = `${endX},${endY}`;
    if (startKey === endKey) return [{ x: startX * 12, y: startY * 12 }];

    const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const keyOf = (x, y, direction) => `${x},${y},${direction}`;
    const heuristic = (x, y) => Math.abs(endX - x) + Math.abs(endY - y);
    const heap = [];
    const push = (item) => {
      let index = heap.length;
      heap.push(item);
      while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (heap[parent].score < item.score
            || (heap[parent].score === item.score && heap[parent].turns <= item.turns)) break;
        heap[index] = heap[parent];
        index = parent;
      }
      heap[index] = item;
    };
    const pop = () => {
      const first = heap[0];
      const last = heap.pop();
      if (heap.length) {
        let index = 0;
        while (true) {
          const left = index * 2 + 1;
          const right = left + 1;
          if (left >= heap.length) break;
          const child = right < heap.length && (
            heap[right].score < heap[left].score
            || (heap[right].score === heap[left].score && heap[right].turns < heap[left].turns)
          ) ? right : left;
          if (heap[child].score > last.score
              || (heap[child].score === last.score && heap[child].turns >= last.turns)) break;
          heap[index] = heap[child];
          index = child;
        }
        heap[index] = last;
      }
      return first;
    };

    const startState = keyOf(startX, startY, 4);
    const costs = new Map([[startState, { steps: 0, turns: 0 }]]);
    const parents = new Map();
    push({ x: startX, y: startY, direction: 4, key: startState, steps: 0, turns: 0, score: heuristic(startX, startY) });
    let destination = null;
    let visits = 0;
    while (heap.length && visits < 30000) {
      const current = pop();
      const knownCost = costs.get(current.key);
      if (current.steps !== knownCost.steps || current.turns !== knownCost.turns) continue;
      if (current.x === endX && current.y === endY) {
        destination = current.key;
        break;
      }
      visits++;
      for (const [direction, [dx, dy]] of directions.entries()) {
        const x = current.x + dx;
        const y = current.y + dy;
        if (x < grid.minX || x > grid.maxX || y < grid.minY || y > grid.maxY) continue;
        const cellKey = `${x},${y}`;
        if (grid.blocked.has(cellKey) && cellKey !== startKey && cellKey !== endKey) continue;
        const from = { x: current.x * 12, y: current.y * 12 };
        const to = { x: x * 12, y: y * 12 };
        const steps = current.steps + 1;
        const turns = current.turns + (current.direction !== 4 && current.direction !== direction ? 1 : 0);
        const key = keyOf(x, y, direction);
        const previous = costs.get(key);
        if (previous && (steps > previous.steps || (steps === previous.steps && turns >= previous.turns))) continue;
        costs.set(key, { steps, turns });
        parents.set(key, current.key);
        push({ x, y, direction, key, steps, turns, score: steps + heuristic(x, y) });
      }
    }
    if (!destination) return null;

    const points = [];
    for (let key = destination; key; key = parents.get(key)) {
      const [x, y] = key.split(',').map(Number);
      points.push({ x: x * 12, y: y * 12 });
      if (key === startState) break;
    }
    return points.reverse();
  }

  function routeWire(wire, grid) {
    const from = chooseTerminalRoutePoints(wire.from, grid);
    const to = chooseTerminalRoutePoints(wire.to, grid);
    const gridPoints = findGridRoute(from.anchor, to.anchor, grid);
    if (!gridPoints) return null;
    const points = [
      from.terminal, from.lead, from.align, from.anchor,
      ...gridPoints.slice(1, -1),
      to.anchor, to.align, to.lead, to.terminal
    ];
    const simplified = [];
    for (const point of points) {
      const last = simplified[simplified.length - 1];
      if (last && last.x === point.x && last.y === point.y) continue;
      while (simplified.length >= 2) {
        const previous = simplified[simplified.length - 2];
        if ((previous.x === last.x && last.x === point.x) || (previous.y === last.y && last.y === point.y)) simplified.pop();
        else break;
      }
      simplified.push(point);
    }
    return {
      points: simplified,
      terminals: [wire.from, wire.to],
      path: simplified.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
    };
  }

  function renderWirePreview(end) {
    const start = getTerminalPosition(state.pendingTerminal);
    if (!start) return;
    let path = ghostLayer.querySelector('.wire-preview');
    let endpoint = ghostLayer.querySelector('.wire-preview-end');
    if (!path || !endpoint) {
      path = makeSvg('path', { class: 'wire-preview' });
      endpoint = makeSvg('circle', { r: 5, class: 'wire-preview-end' });
      ghostLayer.replaceChildren(path, endpoint);
    }
    path.setAttribute('d', routePath(start, end));
    endpoint.setAttribute('cx', end.x);
    endpoint.setAttribute('cy', end.y);
  }

  function clearWireTarget() {
    state.wireTarget?.classList.remove('target');
    state.wireTarget = null;
  }

  function renderWires() {
    wireLayer.replaceChildren();
    const signature = JSON.stringify([
      state.components.map(({ id, x, y, rotation }) => [id, x, y, rotation]),
      state.wires.map(({ id, from, to }) => [id, from, to])
    ]);
    if (signature !== wireRouteSignature || wireRoutes.size !== state.wires.length) {
      wireRoutes.clear();
      wireRouteSignature = signature;
      if (!state.wires.length) return;
      const terminals = state.components.flatMap((component) =>
        terminalSides(component).map((side) => getTerminalPosition(terminalId(component, side)))
      );
      const grid = createRoutingGrid(terminals);
      let failed = false;
      state.wires.forEach((wire, index) => {
        let route = routeWire(wire, grid);
        if (!route) {
          failed = true;
          const from = getTerminalPosition(wire.from);
          const to = getTerminalPosition(wire.to);
          const bendX = Math.round(((from.x + to.x) / 2 + (index - (state.wires.length - 1) / 2) * 24) / 12) * 12;
          const points = [from, { x: bendX, y: from.y }, { x: bendX, y: to.y }, to];
          route = {
            points,
            terminals: [wire.from, wire.to],
            path: points.map((point, pointIndex) => `${pointIndex ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
          };
        }
        wireRoutes.set(wire.id, route);
      });
      if (failed) showToast('A wire could not find a clear route. Move nearby components apart.');
    }

    state.wires.forEach((wire) => {
      const route = wireRoutes.get(wire.id);
      if (!route) return;
      const underlay = makeSvg('path', { d: route.path, class: 'wire-underlay', 'data-wire': wire.id });
      const path = makeSvg('path', { d: route.path, class: 'wire-hit', 'data-wire': wire.id });
      path.addEventListener('click', (event) => {
        event.stopPropagation();
        state.selected = wire.id;
        updateInspector();
        render();
      });
      wireLayer.append(underlay, path, makeSvg('path', {
        d: route.path,
        class: `wire${state.selected === wire.id ? ' selected' : ''}`,
        'data-wire': wire.id
      }));
    });
  }

  function renderCamera() {
    canvas.setAttribute('viewBox', `${camera.x} ${camera.y} ${camera.width} ${camera.height}`);
    const background = canvas.querySelector('.canvas-background');
    background.setAttribute('x', camera.x - camera.width);
    background.setAttribute('y', camera.y - camera.height);
    background.setAttribute('width', camera.width * 3);
    background.setAttribute('height', camera.height * 3);
  }

  function render() {
    renderCamera();
    renderWires();
    renderComponents();
    updateCounts();
    if (latestSimulation) renderSimulation(latestSimulation);
  }

  function refresh() {
    render();
  }

  function updateCounts() {
    const componentCount = state.components.length;
    const wireCount = state.wires.length;
    byId('component-count').textContent = `${componentCount} component${componentCount === 1 ? '' : 's'} · ${wireCount} wire${wireCount === 1 ? '' : 's'}`;
  }

  function selectComponent(id) {
    state.selected = id;
    updateInspector();
    render();
  }

  function updateInspector() {
    const component = componentById(state.selected);
    const wire = state.wires.find((item) => item.id === state.selected);
    const isWire = Boolean(wire);
    byId('empty-inspector').classList.toggle('hidden', Boolean(component || isWire));
    byId('component-inspector').classList.toggle('hidden', !component);
    byId('wire-inspector').classList.toggle('hidden', !wire);
    if (!component) return;
    const definition = definitions[component.type];
    byId('selected-title').textContent = definition.name;
    const selectedIcon = byId('selected-icon');
    selectedIcon.replaceChildren();
    if (component.type === 'resistor') {
      const resistorIcon = makeSvg('svg', { viewBox: '0 0 32 20', class: 'resistor-icon', 'aria-hidden': 'true' });
      resistorIcon.append(makeSvg('path', { d: 'M1 10h6l3-6 4 12 4-12 4 12 4-6h5' }));
      selectedIcon.append(resistorIcon);
    } else if (component.type === 'ground') {
      const groundIcon = makeSvg('svg', { viewBox: '0 0 24 28', class: 'ground-icon-svg', 'aria-hidden': 'true' });
      groundIcon.append(makeSvg('path', { d: 'M12 1v12M4 13h16M7 18h10M10 23h4' }));
      selectedIcon.append(groundIcon);
    } else {
      selectedIcon.textContent = ({ battery: '⊖', lamp: '✳', switch: '⌁' })[component.type];
    }
    byId('component-label').value = component.label;
    byId('value-field').classList.toggle('hidden', component.type === 'switch' || component.type === 'ground');
    byId('switch-field').classList.toggle('hidden', component.type !== 'switch');
    byId('value-label').textContent = definition.valueName;
    byId('component-value').value = component.value ?? '';
    byId('value-unit').textContent = definition.unit;
    byId('switch-toggle').classList.toggle('is-open', !component.closed);
    byId('switch-state-label').textContent = component.closed ? 'Closed' : 'Open';
    byId('property-note').textContent = component.type === 'battery'
      ? 'Terminal a is negative (−); terminal b is positive (+).'
      : component.type === 'ground'
        ? 'Connect this terminal to the circuit to provide its 0 V reference.'
        : 'Drag on the canvas to reposition. Use R to rotate.';
  }

  function setTool(tool) {
    state.tool = tool;
    state.pendingTerminal = null;
    ghostLayer.replaceChildren();
    clearWireTarget();
    byId('wire-instruction-text').textContent = 'Select a terminal to start a wire';
    byId('select-tool').classList.toggle('active', tool === 'select');
    byId('wire-tool').classList.toggle('active', tool === 'wire');
    byId('wire-instruction').classList.toggle('hidden', tool !== 'wire');
    byId('canvas-section').classList.toggle('wire-mode', tool === 'wire');
    renderComponents();
  }

  function invalidateSimulation() {
    latestSimulation = null;
    hasValidSimulation = false;
    byId('node-label-layer').replaceChildren();
    byId('sim-indicator').className = 'sim-indicator';
    byId('sim-result').classList.add('hidden');
    byId('sim-message').className = 'sim-message';
    byId('sim-message').textContent = 'Circuit changed. Run the simulation to update results.';
    byId('properties-tab').classList.add('active');
    byId('results-tab').classList.remove('active');
    byId('properties-tab').setAttribute('aria-pressed', 'true');
    byId('results-tab').setAttribute('aria-pressed', 'false');
    componentLayer.querySelectorAll('.component-symbol.accent circle').forEach((circle) => {
      circle.style.filter = '';
    });
    componentLayer.querySelectorAll('.current-flow-dot').forEach((dot) => dot.remove());
    wireLayer.querySelectorAll('.wire.current-flow').forEach((wire) => wire.classList.remove('current-flow'));
    resetCurrentGraph();
  }

  function clientToSvg(event) {
    const point = canvas.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    return point.matrixTransform(canvas.getScreenCTM().inverse());
  }

  function onComponentPointerDown(event) {
    if (state.tool !== 'select' || event.button !== 0 || spacePressed) return;
    const group = event.currentTarget;
    const component = componentById(group.dataset.id);
    if (!component) return;
    event.stopPropagation();
    canvas.setPointerCapture(event.pointerId);
    const point = clientToSvg(event);
    state.dragging = {
      id: component.id, pointerId: event.pointerId,
      dx: component.x - point.x, dy: component.y - point.y,
      targetX: component.x, targetY: component.y, framePending: false, moved: false
    };
    selectComponent(component.id);
  }

  function applyDraggedPosition(dragging) {
    const component = componentById(dragging.id);
    if (!component || (component.x === dragging.targetX && component.y === dragging.targetY)) return;
    if (!dragging.moved) invalidateSimulation();
    dragging.moved = true;
    component.x = dragging.targetX;
    component.y = dragging.targetY;
    updateDraggedComponent(component);
  }

  function updateDraggedComponent(component) {
    const group = componentLayer.querySelector(`[data-id="${component.id}"]`);
    if (group) group.setAttribute('transform', `translate(${component.x} ${component.y}) rotate(${component.rotation})`);
    for (const side of terminalSides(component)) {
      const id = terminalId(component, side);
      const point = getTerminalPosition(id);
      const terminal = connectionLayer.querySelector(`[data-terminal="${id}"]`);
      if (terminal && point) {
        terminal.setAttribute('cx', point.x);
        terminal.setAttribute('cy', point.y);
      }
    }
    state.wires.forEach((wire, index) => {
      if (!wire.from.startsWith(`${component.id}:`) && !wire.to.startsWith(`${component.id}:`)) return;
      const start = getTerminalPosition(wire.from);
      const end = getTerminalPosition(wire.to);
      const path = routePath(start, end, index - (state.wires.length - 1) / 2);
      wireRoutes.delete(wire.id);
      wireLayer.querySelectorAll(`[data-wire="${wire.id}"]`).forEach((wirePath) => wirePath.setAttribute('d', path));
    });
  }

  canvas.addEventListener('pointermove', (event) => {
    if (state.panning && state.panning.pointerId === event.pointerId) {
      const bounds = canvas.getBoundingClientRect();
      camera.x = state.panning.x - (event.clientX - state.panning.clientX) * camera.width / bounds.width;
      camera.y = state.panning.y - (event.clientY - state.panning.clientY) * camera.height / bounds.height;
      renderCamera();
      return;
    }
    if (state.tool === 'wire' && state.pendingTerminal) {
      const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest('.terminal');
      clearWireTarget();
      const targetId = hovered?.dataset.terminal;
      const target = targetId && targetId !== state.pendingTerminal ? getTerminalPosition(targetId) : null;
      if (target) {
        hovered.classList.add('target');
        state.wireTarget = hovered;
      }
      renderWirePreview(target || clientToSvg(event));
      return;
    }
    if (!state.dragging || state.dragging.pointerId !== event.pointerId) return;
    const point = clientToSvg(event);
    const dragging = state.dragging;
    dragging.targetX = point.x + dragging.dx;
    dragging.targetY = point.y + dragging.dy;
    if (!dragging.framePending) {
      dragging.framePending = true;
      requestAnimationFrame(() => {
        if (state.dragging !== dragging) return;
        dragging.framePending = false;
        applyDraggedPosition(dragging);
      });
    }
  });
  function finishPointerAction(event) {
    if (state.dragging && state.dragging.pointerId === event.pointerId) {
      const dragging = state.dragging;
      applyDraggedPosition(dragging);
      const component = componentById(dragging.id);
      if (dragging.moved && component) {
        component.x = Math.round(component.x / 12) * 12;
        component.y = Math.round(component.y / 12) * 12;
        updateDraggedComponent(component);
        renderWires();
      }
      state.dragging = null;
    }
    if (state.panning && state.panning.pointerId === event.pointerId) {
      state.panning = null;
      byId('canvas-section').classList.remove('is-panning');
    }
  }
  canvas.addEventListener('pointerup', finishPointerAction);
  canvas.addEventListener('pointercancel', finishPointerAction);
  canvas.addEventListener('pointerleave', clearWireTarget);
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 1 && event.button !== 2 && !spacePressed) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    byId('canvas-section').classList.add('is-panning');
    state.panning = {
      pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      x: camera.x, y: camera.y
    };
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const pointer = clientToSvg(event);
    const width = Math.max(550, Math.min(1800, camera.width * (event.deltaY < 0 ? 0.9 : 1.1)));
    const height = width * 0.65;
    const xRatio = (pointer.x - camera.x) / camera.width;
    const yRatio = (pointer.y - camera.y) / camera.height;
    camera.x = pointer.x - xRatio * width;
    camera.y = pointer.y - yRatio * height;
    camera.width = width;
    camera.height = height;
    document.querySelector('.zoom-label').textContent = `${Math.round(1000 / width * 100)}%`;
    renderCamera();
  }, { passive: false });

  function onTerminalClick(event) {
    event.stopPropagation();
    if (state.tool !== 'wire') {
      const id = event.currentTarget.dataset.terminal;
      const component = componentById(id.split(':')[0]);
      if (component) selectComponent(component.id);
      return;
    }
    const id = event.currentTarget.dataset.terminal;
    if (!state.pendingTerminal) {
      state.pendingTerminal = id;
      byId('wire-instruction-text').textContent = 'Select the other terminal to finish the wire';
      renderComponents();
      renderWirePreview(getTerminalPosition(id));
      return;
    }
    addWire(state.pendingTerminal, id);
  }

  canvas.addEventListener('click', (event) => {
    if (event.target.closest('.component') || event.target.closest('.terminal') || event.target.closest('.wire') || event.target.closest('.wire-hit')) return;
    state.selected = null;
    updateInspector();
    render();
  });

  function addFromButton(type) {
    const offsets = { battery: [-200, 0], resistor: [0, -120], lamp: [0, 120], switch: [200, 0], ground: [-280, 0] };
    const center = { x: camera.x + camera.width / 2, y: camera.y + camera.height / 2 };
    const [dx, dy] = offsets[type];
    const sameType = state.components.filter((item) => item.type === type).length;
    addComponent(type, center.x + dx + sameType * 24, center.y + dy + sameType * 24, 0);
    invalidateSimulation();
  }

  document.querySelectorAll('[data-add]').forEach((button) => {
    button.addEventListener('click', () => addFromButton(button.dataset.add));
  });
  byId('select-tool').addEventListener('click', () => setTool('select'));
  byId('wire-tool').addEventListener('click', () => setTool('wire'));
  byId('cancel-wire').addEventListener('click', () => setTool('select'));

  function rotateSelected() {
    const component = componentById(state.selected);
    if (!component) return;
    component.rotation = (component.rotation + 90) % 360;
    render();
    invalidateSimulation();
  }
  function deleteSelected() {
    if (!state.selected) return;
    if (state.selected.startsWith('w')) {
      state.wires = state.wires.filter((wire) => wire.id !== state.selected);
    } else {
      state.components = state.components.filter((component) => component.id !== state.selected);
      state.wires = state.wires.filter((wire) => !wire.from.startsWith(`${state.selected}:`) && !wire.to.startsWith(`${state.selected}:`));
    }
    state.selected = null;
    updateInspector();
    render();
    invalidateSimulation();
  }
  byId('rotate-button').addEventListener('click', rotateSelected);
  byId('delete-button').addEventListener('click', deleteSelected);
  byId('inspector-delete').addEventListener('click', deleteSelected);
  byId('wire-delete').addEventListener('click', deleteSelected);
  byId('switch-toggle').addEventListener('click', () => {
    const component = componentById(state.selected);
    if (!component || component.type !== 'switch') return;
    component.closed = !component.closed;
    render();
    updateInspector();
    invalidateSimulation();
  });

  byId('component-label').addEventListener('input', (event) => {
    const component = componentById(state.selected);
    if (!component) return;
    component.label = event.target.value || definitions[component.type].label;
    render();
  });
  byId('component-label').addEventListener('change', invalidateSimulation);
  byId('component-value').addEventListener('change', (event) => {
    const component = componentById(state.selected);
    if (!component) return;
    const value = Number(event.target.value);
    if (!Number.isFinite(value) || value <= 0) {
      event.target.value = component.value;
      showToast('Enter a value greater than zero.');
      return;
    }
    component.value = value;
    render();
    invalidateSimulation();
  });

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const isControl = target instanceof Element && target.closest('button, input, textarea, select, [contenteditable="true"]');
    if (event.code === 'Space' && !isControl) {
      event.preventDefault();
      spacePressed = true;
      return;
    }
    if (isControl) {
      if (event.key === 'Escape' && target.matches('input, textarea')) target.blur();
      return;
    }
    if (event.key === 'Escape') setTool('select');
    if (event.key === 'Delete' || event.key === 'Backspace') deleteSelected();
    if (event.key.toLowerCase() === 'r' && !event.metaKey && !event.ctrlKey) rotateSelected();
    if (event.key.toLowerCase() === 'v') setTool('select');
    if (event.key.toLowerCase() === 'w') setTool('wire');
    if (event.key.toLowerCase() === 'b') addFromButton('battery');
    if (event.key.toLowerCase() === 'l') addFromButton('lamp');
    if (event.key.toLowerCase() === 's') addFromButton('switch');
    if (event.key.toLowerCase() === 'g') addFromButton('ground');
    if (event.key.toLowerCase() === 'r' && !state.selected) addFromButton('resistor');
  });
  document.addEventListener('keyup', (event) => {
    if (event.code === 'Space') spacePressed = false;
  });
  window.addEventListener('blur', () => { spacePressed = false; });

  function findRoot(parent, item) {
    if (parent.get(item) !== item) parent.set(item, findRoot(parent, parent.get(item)));
    return parent.get(item);
  }
  function union(parent, first, second) {
    const rootA = findRoot(parent, first);
    const rootB = findRoot(parent, second);
    if (rootA !== rootB) parent.set(rootA, rootB);
  }

  function solveLinearSystem(matrix, vector) {
    const n = vector.length;
    for (let index = 0; index < n; index++) {
      const row = matrix[index];
      const scale = Math.max(...row.map(Math.abs));
      if (scale === 0) {
        if (Math.abs(vector[index]) > 1e-12) throw new Error('The circuit has conflicting ideal sources.');
        continue;
      }
      for (let column = 0; column < n; column++) row[column] /= scale;
      vector[index] /= scale;
    }
    const columnScales = Array.from({ length: n }, (_, column) => {
      const scale = Math.max(...matrix.map((row) => Math.abs(row[column])));
      return scale === 0 ? 1 : scale;
    });
    for (let row = 0; row < n; row++) {
      for (let column = 0; column < n; column++) matrix[row][column] /= columnScales[column];
    }

    const pivotColumns = [];
    let pivotRow = 0;
    for (let column = 0; column < n && pivotRow < n; column++) {
      let pivot = pivotRow;
      let pivotScore = 0;
      for (let row = pivotRow; row < n; row++) {
        const score = Math.abs(matrix[row][column]);
        if (score > pivotScore) {
          pivot = row;
          pivotScore = score;
        }
      }
      if (pivotScore < 1e-12) continue;
      [matrix[pivotRow], matrix[pivot]] = [matrix[pivot], matrix[pivotRow]];
      [vector[pivotRow], vector[pivot]] = [vector[pivot], vector[pivotRow]];
      const divisor = matrix[pivotRow][column];
      for (let j = column; j < n; j++) matrix[pivotRow][j] /= divisor;
      vector[pivotRow] /= divisor;
      for (let row = 0; row < n; row++) {
        if (row === pivotRow) continue;
        const factor = matrix[row][column];
        if (factor === 0) continue;
        for (let j = column; j < n; j++) matrix[row][j] -= factor * matrix[pivotRow][j];
        vector[row] -= factor * vector[pivotRow];
      }
      pivotColumns.push(column);
      pivotRow++;
    }

    for (let row = pivotRow; row < n; row++) {
      const rowMagnitude = Math.max(...matrix[row].map(Math.abs));
      if (rowMagnitude < 1e-12 && Math.abs(vector[row]) > 1e-10) {
        throw new Error('The circuit has conflicting ideal source voltages.');
      }
    }

    const freeColumns = new Set(Array.from({ length: n }, (_, index) => index)
      .filter((column) => !pivotColumns.includes(column)));
    const solution = Array(n).fill(0);
    const undetermined = Array(n).fill(false);
    for (let row = 0; row < pivotColumns.length; row++) {
      const column = pivotColumns[row];
      solution[column] = vector[row] / columnScales[column];
      undetermined[column] = [...freeColumns].some((freeColumn) => Math.abs(matrix[row][freeColumn]) > 1e-10);
    }
    for (const column of freeColumns) undetermined[column] = true;
    return { solution, undetermined };
  }

  function simulate() {
    const batteries = state.components.filter((component) => component.type === 'battery');
    const loads = state.components.filter((component) => component.type === 'resistor' || component.type === 'lamp');
    const grounds = state.components.filter((component) => component.type === 'ground');
    if (!grounds.some((ground) => state.wires.some((wire) => {
      const terminal = terminalId(ground, 'a');
      const otherTerminal = wire.from === terminal ? wire.to : wire.to === terminal ? wire.from : null;
      return otherTerminal && componentById(otherTerminal.split(':')[0])?.type !== 'ground';
    }))) {
      throw new Error('Add and connect a ground component before running the simulation.');
    }
    const parent = new Map();
    for (const component of state.components) {
      for (const side of terminalSides(component)) {
        parent.set(terminalId(component, side), terminalId(component, side));
      }
    }
    for (const wire of state.wires) union(parent, wire.from, wire.to);
    for (const ground of grounds.slice(1)) {
      union(parent, terminalId(grounds[0], 'a'), terminalId(ground, 'a'));
    }
    const nodes = [...new Set([...parent.keys()].map((item) => findRoot(parent, item)))];
    const idealBranches = [
      ...batteries.map((component) => ({ component, voltage: component.value })),
      ...state.components
        .filter((component) => component.type === 'switch' && component.closed)
        .map((component) => ({ component, voltage: 0 }))
    ];

    const islands = new Map(nodes.map((node) => [node, node]));
    for (const { component } of [...loads.map((component) => ({ component })), ...idealBranches]) {
      union(islands, findRoot(parent, terminalId(component, 'a')), findRoot(parent, terminalId(component, 'b')));
    }
    const groundNode = findRoot(parent, terminalId(grounds[0], 'a'));
    const islandRoots = new Map();
    for (const node of nodes) {
      const island = findRoot(islands, node);
      if (!islandRoots.has(island)) islandRoots.set(island, node);
      if (node === groundNode) islandRoots.set(island, groundNode);
    }
    const referenceNodes = new Set(islandRoots.values());
    const nodeIndex = new Map(nodes.filter((node) => !referenceNodes.has(node)).map((node, index) => [node, index]));
    const branchIndex = new Map(idealBranches.map(({ component }, index) => [component.id, nodeIndex.size + index]));
    const size = nodeIndex.size + idealBranches.length;
    const matrix = Array.from({ length: size }, () => Array(size).fill(0));
    const vector = Array(size).fill(0);

    const addConductance = (nodeA, nodeB, conductance) => {
      const i = nodeIndex.get(nodeA);
      const j = nodeIndex.get(nodeB);
      if (i !== undefined) matrix[i][i] += conductance;
      if (j !== undefined) matrix[j][j] += conductance;
      if (i !== undefined && j !== undefined) {
        matrix[i][j] -= conductance;
        matrix[j][i] -= conductance;
      }
    };
    for (const load of loads) {
      const nodeA = findRoot(parent, terminalId(load, 'a'));
      const nodeB = findRoot(parent, terminalId(load, 'b'));
      if (nodeA === nodeB) continue;
      addConductance(nodeA, nodeB, 1 / load.value);
    }
    for (const { component, voltage } of idealBranches) {
      const nodeA = findRoot(parent, terminalId(component, 'a'));
      const nodeB = findRoot(parent, terminalId(component, 'b'));
      const index = branchIndex.get(component.id);
      const aIndex = nodeIndex.get(nodeA);
      const bIndex = nodeIndex.get(nodeB);
      if (aIndex !== undefined) matrix[aIndex][index] += 1;
      if (bIndex !== undefined) matrix[bIndex][index] -= 1;
      if (aIndex !== undefined) matrix[index][aIndex] -= 1;
      if (bIndex !== undefined) matrix[index][bIndex] += 1;
      vector[index] = voltage;
    }
    const solved = size ? solveLinearSystem(matrix, vector) : { solution: [], undetermined: [] };
    const { solution, undetermined } = solved;
    const voltageAt = (node) => {
      if (referenceNodes.has(node)) return 0;
      const index = nodeIndex.get(node);
      return undetermined[index] ? null : solution[index];
    };
    const referenceIndex = new Map([...referenceNodes].map((node, index) => [node, index + 1]));
    const nodeNames = new Map(nodes.map((node) => [
      node,
      referenceNodes.has(node)
        ? `GND${referenceIndex.get(node)}`
        : `N${nodeIndex.get(node) + 1}`
    ]));
    const nodeMembers = new Map(nodes.map((node) => [node, []]));
    const nodeTerminals = new Map(nodes.map((node) => [node, []]));
    for (const terminal of parent.keys()) {
      const [componentId, side] = terminal.split(':');
      const node = findRoot(parent, terminal);
      nodeMembers.get(node).push(`${componentById(componentId).label}.${side}`);
      nodeTerminals.get(node).push(terminal);
    }
    const nodeRows = nodes.map((node) => {
      return {
        name: nodeNames.get(node),
        members: nodeMembers.get(node),
        terminals: nodeTerminals.get(node),
        voltage: voltageAt(node)
      };
    });
    const branchRows = state.components.filter((component) => component.type !== 'ground').map((component) => {
      const nodeA = findRoot(parent, terminalId(component, 'a'));
      const nodeB = findRoot(parent, terminalId(component, 'b'));
      let current = 0;
      let voltage = null;
      if (component.type === 'battery' || (component.type === 'switch' && component.closed)) {
        const index = branchIndex.get(component.id);
        current = undetermined[index] ? null : solution[index];
        const voltageA = voltageAt(nodeA);
        const voltageB = voltageAt(nodeB);
        voltage = voltageA === null || voltageB === null ? null : voltageA - voltageB;
      } else if (component.type === 'resistor' || component.type === 'lamp') {
        const voltageA = voltageAt(nodeA);
        const voltageB = voltageAt(nodeB);
        voltage = voltageA === null || voltageB === null ? null : voltageA - voltageB;
        current = voltage === null ? null : voltage / component.value;
      } else if (component.type === 'switch' && !component.closed
          && findRoot(islands, nodeA) === findRoot(islands, nodeB)) {
        const voltageA = voltageAt(nodeA);
        const voltageB = voltageAt(nodeB);
        voltage = voltageA === null || voltageB === null ? null : voltageA - voltageB;
      }
      return { id: component.id, label: component.label, type: component.type, current, voltage };
    });
    const sourceCurrent = batteries.length === 1
      ? branchRows.find((branch) => branch.type === 'battery').current
      : null;
    const equivalentResistance = sourceCurrent !== null && Math.abs(sourceCurrent) > 0
      ? Math.abs(batteries[0].value / sourceCurrent)
      : null;
    const hasIndeterminateCurrent = branchRows.some((branch) => branch.current === null);
    const current = hasIndeterminateCurrent
      ? null
      : Math.max(0, ...branchRows.map((branch) => Math.abs(branch.current)));
    const activeNodes = new Set();
    for (const branch of branchRows) {
      if (branch.current === null || Math.abs(branch.current) < 1e-12) continue;
      const component = componentById(branch.id);
      activeNodes.add(findRoot(parent, terminalId(component, 'a')));
      activeNodes.add(findRoot(parent, terminalId(component, 'b')));
    }
    const activeWireIds = state.wires
      .filter((wire) => activeNodes.has(findRoot(parent, wire.from)))
      .map((wire) => wire.id);
    const sourceVoltages = batteries.map(({ label, value }) => ({ label, value }));
    return { current, sourceVoltages, equivalentResistance, nodeRows, branchRows, activeWireIds };
  }

  function formatNumber(value) {
    if (!Number.isFinite(value)) return '∞';
    return Number(value.toPrecision(6)).toString();
  }
  function formatVoltage(value) {
    return value === null ? 'Undetermined' : `${value.toFixed(1)} V`;
  }
  function formatCurrent(amps) {
    if (amps >= 1) return `${formatNumber(amps)} A`;
    if (amps >= 0.001) return `${formatNumber(amps * 1000)} mA`;
    return `${formatNumber(amps * 1e6)} μA`;
  }
  function formatSignedCurrent(amps) {
    if (amps === null) return 'Undetermined';
    return `${amps < 0 ? '−' : ''}${formatCurrent(Math.abs(amps))}`;
  }

  function renderAnalysisRows(elementId, rows, getLabel, getValue) {
    const list = byId(elementId);
    list.replaceChildren();
    for (const row of rows) {
      const wrapper = document.createElement('div');
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = getLabel(row);
      value.textContent = getValue(row);
      wrapper.append(label, value);
      list.append(wrapper);
    }
  }

  function renderNodeLabels(rows) {
    const layer = byId('node-label-layer');
    layer.replaceChildren();
    for (const node of rows) {
      const point = getTerminalPosition(node.terminals[0]);
      if (!point) continue;
      const x = point.x;
      const y = point.y - 14;
      const width = Math.max(34, node.name.length * 7 + 12);
      const label = makeSvg('g', {
        class: 'node-label',
        transform: `translate(${x} ${y})`
      });
      label.append(makeSvg('rect', {
        x: -width / 2, y: -9, width, height: 18, rx: 4
      }));
      const text = makeSvg('text', { x: 0, y: 4 });
      text.textContent = node.name;
      const title = makeSvg('title');
      title.textContent = `${node.name}: ${formatVoltage(node.voltage)} · ${node.members.join(', ')}`;
      label.append(text, title);
      layer.append(label);
    }
  }

  function resetCurrentGraph() {
    byId('current-graph-layer').replaceChildren();
    byId('current-graph').classList.add('hidden');
    byId('graph-empty').classList.remove('hidden');
    byId('graph-empty').textContent = 'Run the simulation to plot component currents.';
    byId('current-graph-caption').classList.add('hidden');
  }

  function renderCurrentGraph(branchRows) {
    const graph = byId('current-graph');
    const layer = byId('current-graph-layer');
    const empty = byId('graph-empty');
    layer.replaceChildren();
    if (!branchRows.length) {
      graph.classList.add('hidden');
      empty.classList.remove('hidden');
      empty.textContent = 'Add components to plot branch currents.';
      byId('current-graph-caption').classList.add('hidden');
      return;
    }

    const knownCurrents = branchRows
      .map((branch) => branch.current === null ? null : Math.abs(branch.current))
      .filter((current) => current !== null && Number.isFinite(current));
    const maximum = Math.max(0, ...knownCurrents);
    const scale = maximum || 1;
    const left = 38;
    const right = 272;
    const top = 12;
    const bottom = 105;
    const height = bottom - top;
    const width = right - left;

    for (let tick = 0; tick <= 4; tick++) {
      const ratio = tick / 4;
      const y = bottom - ratio * height;
      layer.append(makeSvg('line', {
        x1: left, y1: y, x2: right, y2: y,
        class: tick === 0 ? 'graph-axis' : 'graph-grid'
      }));
      if (tick === 0 || tick === 4) {
        const label = makeSvg('text', { x: left - 5, y: y + 3, class: 'graph-scale-label' });
        label.textContent = formatCurrent(maximum * ratio);
        layer.append(label);
      }
    }

    const slot = width / branchRows.length;
    const barWidth = Math.max(3, Math.min(24, slot * 0.58));
    const labelStride = Math.max(1, Math.ceil(branchRows.length / 10));
    branchRows.forEach((branch, index) => {
      const x = left + slot * (index + 0.5);
      const value = branch.current === null ? null : Math.abs(branch.current);
      const barHeight = value === null ? 3 : Math.max(value > 0 ? 2 : 1, value / scale * height);
      const bar = makeSvg('rect', {
        x: x - barWidth / 2,
        y: bottom - barHeight,
        width: barWidth,
        height: barHeight,
        rx: 2,
        class: `graph-bar${branch.current === null ? ' unknown' : branch.current < 0 ? ' negative' : ''}`
      });
      const title = makeSvg('title');
      title.textContent = `${branch.label}: ${formatSignedCurrent(branch.current)}`;
      bar.append(title);
      layer.append(bar);
      if (index % labelStride === 0 || index === branchRows.length - 1) {
        const label = makeSvg('text', { x, y: 120, class: 'graph-component-label' });
        label.textContent = branch.label;
        layer.append(label);
      }
    });

    const hasUnknown = branchRows.some((branch) => branch.current === null);
    const description = hasUnknown
      ? 'Some ideal-branch currents are undetermined.'
      : `Peak current is ${formatCurrent(maximum)}.`;
    graph.setAttribute('aria-label', `Branch current magnitudes for ${branchRows.length} components. ${description}`);
    graph.classList.remove('hidden');
    empty.classList.add('hidden');
    byId('current-graph-caption').classList.remove('hidden');
  }

  function runSimulation() {
    try {
      const result = simulate();
      latestSimulation = result;
      hasValidSimulation = true;
      renderNodeLabels(result.nodeRows);
      byId('result-voltage').textContent = result.sourceVoltages.length
        ? result.sourceVoltages.map((source) => `${source.label}: ${formatNumber(source.value)} V`).join(' · ')
        : '—';
      byId('result-current').textContent = result.current === null ? 'Undetermined' : formatCurrent(result.current);
      byId('result-resistance').textContent = result.equivalentResistance === null ? '—' : `${formatNumber(result.equivalentResistance)} Ω`;
      renderAnalysisRows('node-results', result.nodeRows,
        (node) => `${node.name}:`,
        (node) => formatVoltage(node.voltage));
      result.nodeRows.forEach((node, index) => {
        byId('node-results').children[index]?.setAttribute('title', node.members.join(', '));
      });
      renderAnalysisRows('branch-results', result.branchRows,
        (branch) => `${branch.label} · ${definitions[branch.type].name}`,
        (branch) => formatSignedCurrent(branch.current));
      renderCurrentGraph(result.branchRows);
      byId('sim-result').classList.remove('hidden');
      byId('sim-indicator').className = 'sim-indicator running';
      byId('sim-message').className = 'sim-message success';
      const hasIndeterminateCurrent = result.branchRows.some((branch) => branch.current === null);
      byId('sim-message').textContent = hasIndeterminateCurrent
        ? 'Solved. Some ideal-branch currents are not uniquely determined; see the branch list.'
        : `Solved successfully. ${result.current > 0 ? 'Current is flowing through one or more branches.' : 'No current is flowing.'}`;
      renderSimulation(result);
      return true;
    } catch (error) {
      latestSimulation = null;
      hasValidSimulation = false;
      renderNodeLabels([]);
      resetCurrentGraph();
      byId('sim-result').classList.add('hidden');
      byId('sim-indicator').className = 'sim-indicator error';
      byId('sim-message').className = 'sim-message error';
      byId('sim-message').textContent = error.message;
      return false;
    }
  }
  byId('simulate-button').addEventListener('click', runSimulation);
  byId('top-run-button').addEventListener('click', () => byId('simulate-button').click());

  function createCircuitReport(result) {
    const pageWidth = 595;
    const pageHeight = 842;
    const margin = 42;
    const contentWidth = pageWidth - margin * 2;
    const pages = [];
    let commands = [];
    let cursorY = 0;
    const color = (hex) => {
      const channels = hex.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16) / 255);
      return channels.map((channel) => Number(channel.toFixed(3))).join(' ');
    };
    const safeText = (value) => String(value)
      .replaceAll('Ω', 'ohm').replaceAll('μ', 'u').replaceAll('µ', 'u')
      .replaceAll('→', 'to').replaceAll('−', '-').replaceAll('·', '|')
      .replaceAll('∞', 'infinity').replace(/[^\x20-\x7E]/g, '?')
      .replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
    const addText = (x, y, value, size = 9, hex = '#26323d', bold = false, maxWidth = Infinity) => {
      let text = String(value);
      const maxLength = Number.isFinite(maxWidth) ? Math.max(1, Math.floor(maxWidth / (size * 0.53))) : Infinity;
      if (text.length > maxLength) text = `${text.slice(0, Math.max(0, maxLength - 3))}...`;
      commands.push(`${color(hex)} rg BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${safeText(text)}) Tj ET`);
    };
    const addRect = (x, y, width, height, hex, stroke = false) => {
      commands.push(`${color(hex)} ${stroke ? 'RG' : 'rg'} ${x} ${y} ${width} ${height} re ${stroke ? 'S' : 'f'}`);
    };
    const addLine = (x1, y1, x2, y2, hex = '#dce4e9') => {
      commands.push(`${color(hex)} RG 0.6 w ${x1} ${y1} m ${x2} ${y2} l S`);
    };
    const openPage = () => {
      commands = [];
      addRect(0, 0, pageWidth, pageHeight, '#f5f7f9');
      addRect(0, 770, pageWidth, 72, '#16232e');
      addText(margin, 810, 'CURRENT  /  CIRCUIT STUDIO', 9, '#75e0bd', true);
      addText(margin, 787, 'DC circuit analysis report', 18, '#f4f7f8', true);
      addText(pageWidth - margin - 105, 810, new Date().toLocaleDateString(), 8, '#b8c5ce', false, 105);
      cursorY = 746;
    };
    const closePage = () => {
      const pageNumber = pages.length + 1;
      addLine(margin, 34, pageWidth - margin, 34, '#d7e0e6');
      addText(margin, 19, 'Generated by Current Circuit Studio | SI units', 7, '#76838e');
      addText(pageWidth - margin - 48, 19, `PAGE ${pageNumber}`, 7, '#76838e', true);
      pages.push(commands.join('\n'));
    };
    const newPage = () => {
      closePage();
      openPage();
    };
    const ensureSpace = (height) => {
      if (cursorY - height < 52) newPage();
    };
    const drawTable = (title, columns, rows) => {
      ensureSpace(56);
      addText(margin, cursorY, title.toUpperCase(), 9, '#1e765c', true);
      cursorY -= 13;
      const widths = columns.map((column) => column.width);
      const rowHeight = 20;
      const drawHead = () => {
        addRect(margin, cursorY - 5, contentWidth, rowHeight, '#e4ebef');
        let x = margin + 8;
        columns.forEach((column, index) => {
          addText(x, cursorY + 2, column.label, 7.5, '#46545f', true, widths[index] - 12);
          x += widths[index];
        });
        cursorY -= rowHeight;
      };
      drawHead();
      for (const [rowIndex, row] of rows.entries()) {
        if (cursorY - rowHeight < 52) {
          newPage();
          addText(margin, cursorY, `${title.toUpperCase()} (CONTINUED)`, 9, '#1e765c', true);
          cursorY -= 13;
          drawHead();
        }
        if (rowIndex % 2 === 0) addRect(margin, cursorY - 5, contentWidth, rowHeight, '#fbfcfd');
        let x = margin + 8;
        row.forEach((value, index) => {
          addText(x, cursorY + 2, value, 7.5, '#34424d', false, widths[index] - 12);
          x += widths[index];
        });
        cursorY -= rowHeight;
      }
      cursorY -= 18;
    };

    openPage();
    const currentText = result
      ? (result.current === null ? 'Undetermined' : formatCurrent(result.current))
      : 'Not available';
    const statusText = result
      ? (result.branchRows.some((branch) => branch.current === null) ? 'Solved with undetermined ideal-branch current(s)' : 'Solved successfully')
      : 'Simulation could not be solved; see app status';
    addText(margin, cursorY, 'OVERVIEW', 9, '#1e765c', true);
    cursorY -= 17;
    addText(margin, cursorY, statusText, 10, result ? '#26323d' : '#9a493f', true);
    cursorY -= 28;
    const metrics = [
      ['COMPONENTS', String(state.components.length)],
      ['WIRES', String(state.wires.length)],
      ['DC SOURCES', String(state.components.filter((component) => component.type === 'battery').length)],
      ['MAX BRANCH CURRENT', currentText]
    ];
    const gap = 9;
    const metricWidth = (contentWidth - gap * 3) / 4;
    metrics.forEach(([label, value], index) => {
      const x = margin + index * (metricWidth + gap);
      addRect(x, cursorY - 43, metricWidth, 43, '#eaf2ef');
      addText(x + 8, cursorY - 16, label, 6.5, '#60756e', true, metricWidth - 14);
      addText(x + 8, cursorY - 33, value, 9, '#1c6b53', true, metricWidth - 14);
    });
    cursorY -= 65;
    if (result) {
      const sourceLine = result.sourceVoltages.length
        ? result.sourceVoltages.map((source) => `${source.label}: ${formatNumber(source.value)} V`).join(' | ')
        : 'No DC sources';
      addText(margin, cursorY, `Sources: ${sourceLine}`, 8, '#4e5b65', false, contentWidth);
      cursorY -= 14;
      const resistanceText = result.equivalentResistance === null ? 'not defined' : `${formatNumber(result.equivalentResistance)} ohm`;
      addText(margin, cursorY, `Equivalent resistance (single source): ${resistanceText}`, 8, '#4e5b65');
      cursorY -= 14;
      addText(margin, cursorY, 'Current is signed a to b; each disconnected island has its own 0 V reference.', 7, '#64717b', false, contentWidth);
      cursorY -= 18;
    } else {
      addText(margin, cursorY, byId('sim-message').textContent, 8, '#9a493f', false, contentWidth);
      cursorY -= 8;
    }

    if (state.components.length) {
      const panelHeight = 154;
      const panelY = cursorY - panelHeight;
      addRect(margin, panelY, contentWidth, panelHeight, '#ffffff');
      addRect(margin, panelY, contentWidth, panelHeight, '#dce4e9', true);
      addText(margin + 12, panelY + panelHeight - 18, 'CIRCUIT LAYOUT', 8, '#1e765c', true);
      addText(pageWidth - margin - 105, panelY + panelHeight - 18, 'Filled terminal = connected', 6.5, '#64717b', false, 96);
      const points = state.components.flatMap((component) => [
        { x: component.x, y: component.y },
        ...terminalSides(component).map((side) => getTerminalPosition(terminalId(component, side)))
      ]);
      const minX = Math.min(...points.map((point) => point.x));
      const maxX = Math.max(...points.map((point) => point.x));
      const minY = Math.min(...points.map((point) => point.y));
      const maxY = Math.max(...points.map((point) => point.y));
      const scale = Math.min((contentWidth - 46) / Math.max(1, maxX - minX), 112 / Math.max(1, maxY - minY));
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      const mapPoint = (point) => ({
        x: margin + contentWidth / 2 + (point.x - centerX) * scale,
        y: panelY + 68 - (point.y - centerY) * scale
      });
      state.wires.forEach((wire, index) => {
        const route = wireRoutes.get(wire.id);
        const from = getTerminalPosition(wire.from);
        const to = getTerminalPosition(wire.to);
        const lane = index - (state.wires.length - 1) / 2;
        const bendX = Math.round(((from.x + to.x) / 2 + lane * 16) / 12) * 12;
        const points = route?.points || [from, { x: bendX, y: from.y }, { x: bendX, y: to.y }, to];
        const bends = points.map(mapPoint);
        for (let pointIndex = 1; pointIndex < bends.length; pointIndex++) {
          addLine(bends[pointIndex - 1].x, bends[pointIndex - 1].y, bends[pointIndex].x, bends[pointIndex].y, '#42a982');
        }
      });
      for (const component of state.components) {
        const center = mapPoint(component);
        const boxWidth = Math.min(42, Math.max(24, component.label.length * 4.2 + 10));
        addRect(center.x - boxWidth / 2, center.y - 7, boxWidth, 14, '#eaf2ef');
        addRect(center.x - boxWidth / 2, center.y - 7, boxWidth, 14, '#b9d8ca', true);
        addText(center.x - boxWidth / 2 + 3, center.y - 2.5, component.label, 6, '#244638', true, boxWidth - 6);
      }
      for (const wire of state.wires) {
        for (const id of [wire.from, wire.to]) {
          const point = mapPoint(getTerminalPosition(id));
          addRect(point.x - 1.8, point.y - 1.8, 3.6, 3.6, '#1e765c');
        }
      }
      cursorY = panelY - 20;
    }

    const componentRows = state.components.map((component) => {
      const detail = component.type === 'switch'
        ? (component.closed ? 'Closed' : 'Open')
        : component.type === 'ground'
          ? '0 V reference'
          : `${formatNumber(component.value)} ${definitions[component.type].unit}`;
      return [component.label, definitions[component.type].name, detail, `${Math.round(component.x)}, ${Math.round(component.y)} @ ${component.rotation} deg`];
    });
    drawTable('Components', [
      { label: 'Label', width: 95 }, { label: 'Type', width: 150 },
      { label: 'Value / state', width: 150 }, { label: 'Position / rotation', width: 116 }
    ], componentRows);

    if (result) {
      drawTable('Node voltages', [
        { label: 'Node', width: 83 }, { label: 'Connected terminals', width: 340 }, { label: 'Voltage', width: 88 }
      ], result.nodeRows.flatMap((node) => node.members.map((member) => [
        node.name, member, formatVoltage(node.voltage)
      ])));
      drawTable('Component branch currents (positive is terminal a to b)', [
        { label: 'Component', width: 145 }, { label: 'Voltage a - b', width: 170 }, { label: 'Current a to b', width: 196 }
      ], result.branchRows.map((branch) => [
        `${branch.label} (${definitions[branch.type].name})`,
        branch.voltage === null ? 'Undetermined' : `${formatNumber(branch.voltage)} V`,
        formatSignedCurrent(branch.current)
      ]));
    }
    const terminalName = (id) => {
      const [componentId, side] = id.split(':');
      return `${componentById(componentId)?.label || componentId}.${side}`;
    };
    drawTable('Wire connections', [
      { label: 'Wire', width: 75 }, { label: 'From terminal', width: 210 }, { label: 'To terminal', width: 226 }
    ], state.wires.map((wire) => [wire.id, terminalName(wire.from), terminalName(wire.to)]));
    closePage();

    const objects = [];
    const addObject = (value) => { objects.push(value); return objects.length; };
    addObject('<< /Type /Catalog /Pages 2 0 R >>');
    addObject(`<< /Type /Pages /Kids [${pages.map((_, index) => `${5 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
    pages.forEach((content, index) => {
      const pageId = 5 + index * 2;
      const contentId = pageId + 1;
      addObject(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`);
      addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    });
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, index) => {
      offsets.push(pdf.length);
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return new Blob([pdf], { type: 'application/pdf' });
  }

  byId('save-button').addEventListener('click', () => {
    if (!hasValidSimulation) runSimulation();
    const report = createCircuitReport(hasValidSimulation ? latestSimulation : null);
    const url = URL.createObjectURL(report);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'current-circuit-report.pdf';
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Circuit analysis saved as current-circuit-report.pdf.');
  });

  function renderSimulation(result) {
    componentLayer.querySelectorAll('.current-flow-dot').forEach((dot) => dot.remove());
    const activeWireIds = new Set(result.activeWireIds);
    wireLayer.querySelectorAll('.wire').forEach((wire) => {
      wire.classList.toggle('current-flow', activeWireIds.has(wire.dataset.wire));
    });
    for (const branch of result.branchRows) {
      const component = componentById(branch.id);
      if (!component) continue;
      const group = componentLayer.querySelector(`[data-id="${component.id}"]`);
      if (!group) continue;
      if (branch.type === 'lamp') {
        const circle = group.querySelector('circle:not(.terminal)');
        if (circle) circle.style.filter = Math.abs(branch.current || 0) > 0.001 ? 'drop-shadow(0 0 9px #efbd6c)' : '';
      }
      if (branch.current === null || Math.abs(branch.current) < 1e-12) continue;
      const symbol = group.querySelector('.component-symbol');
      if (!symbol) continue;
      const start = branch.current > 0 ? -definitions[component.type].terminals : definitions[component.type].terminals;
      const end = -start;
      const dot = makeSvg('circle', { cx: start, cy: 0, r: 3, class: 'current-flow-dot' });
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        dot.append(makeSvg('animate', {
          attributeName: 'cx',
          values: `${start};${end}`,
          dur: '1s',
          repeatCount: 'indefinite'
        }));
      }
      symbol.append(dot);
    }
  }

  byId('reset-button').addEventListener('click', () => {
    state.components = [];
    state.wires = [];
    state.selected = null;
    state.pendingTerminal = null;
    state.nextId = 1;
    camera.x = 0;
    camera.y = 0;
    camera.width = 1000;
    camera.height = 650;
    document.querySelector('.zoom-label').textContent = '100%';
    updateInspector();
    render();
    invalidateSimulation();
    byId('sim-message').className = 'sim-message';
    byId('sim-message').textContent = 'Empty circuit. Add a source and components, then connect their terminals.';
    setTool('select');
    showToast('Started a new empty circuit.');
  });

  byId('help-button').addEventListener('click', () => byId('help-modal').classList.remove('hidden'));
  byId('close-help').addEventListener('click', () => byId('help-modal').classList.add('hidden'));
  byId('help-modal').addEventListener('click', (event) => {
    if (event.target === byId('help-modal')) byId('help-modal').classList.add('hidden');
  });
  byId('properties-tab').addEventListener('click', () => {
    byId('properties-tab').classList.add('active');
    byId('results-tab').classList.remove('active');
    byId('properties-tab').setAttribute('aria-pressed', 'true');
    byId('results-tab').setAttribute('aria-pressed', 'false');
  });
  byId('results-tab').addEventListener('click', () => {
    byId('properties-tab').classList.remove('active');
    byId('results-tab').classList.add('active');
    byId('properties-tab').setAttribute('aria-pressed', 'false');
    byId('results-tab').setAttribute('aria-pressed', 'true');
    if (hasValidSimulation) {
      byId('sim-result').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    byId('sim-message').textContent = 'Run the simulation to see results for the current circuit.';
    byId('simulate-button').focus();
    byId('simulate-button').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  byId('component-value').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') event.target.blur();
  });

  const battery = addComponent('battery', 220, 330, 90, { label: 'V1', value: 9 });
  const resistor = addComponent('resistor', 500, 205, 0, { label: 'R1', value: 220 });
  const circuitSwitch = addComponent('switch', 780, 330, 90, { label: 'S1', closed: true });
  const lamp = addComponent('lamp', 500, 455, 0, { label: 'L1', value: 100 });
  const ground = addComponent('ground', 140, 274, 0, { label: 'GND' });
  state.wires = [
    { id: `w${state.nextId++}`, from: terminalId(battery, 'a'), to: terminalId(resistor, 'a') },
    { id: `w${state.nextId++}`, from: terminalId(resistor, 'b'), to: terminalId(circuitSwitch, 'a') },
    { id: `w${state.nextId++}`, from: terminalId(circuitSwitch, 'b'), to: terminalId(lamp, 'b') },
    { id: `w${state.nextId++}`, from: terminalId(lamp, 'a'), to: terminalId(battery, 'b') },
    { id: `w${state.nextId++}`, from: terminalId(battery, 'a'), to: terminalId(ground, 'a') }
  ];
  state.selected = null;
  updateInspector();
  render();
})();
