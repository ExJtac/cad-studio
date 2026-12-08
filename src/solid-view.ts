import {
  cameraBasis, clipMatrix, modelSphere, orbit, pan, viewCamera, zoomAt, type OrbitCamera, type Vec3, type ViewName,
} from "./orbit.ts";

/** Display data for one solid: a triangle mesh and its boundary-edge polylines, in one coordinate frame. */
export type SolidGeometry = Readonly<{
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  edgePoints: Float32Array;
  /** [first float, float count, edge key] per edge, as the kernel reports them. */
  edgeGroups: Int32Array;
  /** Unit direction of a reference axis through the frame's origin. */
  axis?: Vec3;
}>;

export type SolidView = Readonly<{
  /** Show a model fitted to the canvas. `keepOrientation` keeps the current orbit angles instead of the isometric view. */
  show(geometry: SolidGeometry, keepOrientation?: boolean): void;
  clear(): void;
  setView(name: ViewName): void;
  fit(): void;
  setEdges(visible: boolean): void;
}>;

const meshVertex = `#version 300 es
in vec3 position;
in vec3 normal;
uniform mat4 clip;
uniform mat3 basis;
out vec3 eyeNormal;
void main() {
  eyeNormal = basis * normal;
  gl_Position = clip * vec4(position, 1.0);
}`;
const meshFragment = `#version 300 es
precision highp float;
in vec3 eyeNormal;
uniform vec3 color;
out vec4 shade;
void main() {
  vec3 n = normalize(eyeNormal);
  if (n.z < 0.0) n = -n;
  float key = max(dot(n, normalize(vec3(0.35, 0.55, 0.76))), 0.0);
  float fill = max(dot(n, normalize(vec3(-0.6, -0.2, 0.77))), 0.0);
  shade = vec4(color * (0.26 + 0.62 * key + 0.16 * fill), 1.0);
}`;
const lineVertex = `#version 300 es
in vec3 position;
uniform mat4 clip;
void main() {
  gl_Position = clip * vec4(position, 1.0);
}`;
const lineFragment = `#version 300 es
precision highp float;
uniform vec3 color;
out vec4 shade;
void main() {
  shade = vec4(color, 1.0);
}`;

const background = [0.063, 0.086, 0.094] as const;
const solidColor = [0.47, 0.66, 0.74] as const;
const edgeColor = [0.03, 0.05, 0.06] as const;
const axisColor = [0.95, 0.72, 0.29] as const;
const degreesPerPixel = 0.4;
const keyStep = 15;

function linePairs(groups: Int32Array): Uint32Array {
  const pairs: number[] = [];
  for (let group = 0; group + 2 < groups.length; group += 3) {
    const first = groups[group] / 3;
    const count = groups[group + 1] / 3;
    for (let point = 0; point + 1 < count; point++) pairs.push(first + point, first + point + 1);
  }
  return new Uint32Array(pairs);
}

/**
 * Draw a solid in a WebGL2 canvas with orbit, pan and zoom. Returns undefined when the browser cannot
 * provide WebGL2. The view only displays kernel tessellations; no geometry is derived from it.
 */
export function createSolidView(canvas: HTMLCanvasElement): SolidView | undefined {
  const context = canvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!context) return undefined;
  const gl = context;
  let camera = viewCamera("iso");
  let geometry: SolidGeometry | undefined;
  let sphere: ReturnType<typeof modelSphere> | undefined;
  let showEdges = true;
  let frame = 0;
  let drawn = 0;
  let resources: ReturnType<typeof build> | undefined;
  let model: { mesh: WebGLVertexArrayObject; triangles: number; edges: WebGLVertexArrayObject; edgeIndices: number;
    axis?: WebGLVertexArrayObject; buffers: WebGLBuffer[] } | undefined;

  function program(vertex: string, fragment: string) {
    const linked = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(linked, shader);
      gl.deleteShader(shader);
    }
    gl.bindAttribLocation(linked, 0, "position");
    gl.bindAttribLocation(linked, 1, "normal");
    gl.linkProgram(linked);
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`The 3D view could not prepare its shaders. ${gl.getProgramInfoLog(linked) ?? ""}`.trim());
    }
    return linked;
  }

  function build() {
    const mesh = program(meshVertex, meshFragment);
    const line = program(lineVertex, lineFragment);
    return {
      mesh, line,
      meshClip: gl.getUniformLocation(mesh, "clip"), meshBasis: gl.getUniformLocation(mesh, "basis"),
      meshColor: gl.getUniformLocation(mesh, "color"),
      lineClip: gl.getUniformLocation(line, "clip"), lineColor: gl.getUniformLocation(line, "color"),
    };
  }

  function release() {
    if (!model) return;
    for (const buffer of model.buffers) gl.deleteBuffer(buffer);
    for (const array of [model.mesh, model.edges, model.axis]) if (array) gl.deleteVertexArray(array);
    model = undefined;
  }

  function upload(source: SolidGeometry, bounds: NonNullable<typeof sphere>) {
    release();
    const buffers: WebGLBuffer[] = [];
    const array = (attributes: readonly Float32Array[], indices?: Uint32Array) => {
      const vertexArray = gl.createVertexArray()!;
      gl.bindVertexArray(vertexArray);
      attributes.forEach((data, location) => {
        const buffer = gl.createBuffer()!;
        buffers.push(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
      });
      if (indices) {
        const buffer = gl.createBuffer()!;
        buffers.push(buffer);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      }
      gl.bindVertexArray(null);
      return vertexArray;
    };
    const pairs = linePairs(source.edgeGroups);
    let axis: WebGLVertexArrayObject | undefined;
    if (source.axis) {
      const [x, y, z] = source.axis;
      const middle = bounds.center[0] * x + bounds.center[1] * y + bounds.center[2] * z;
      const reach = bounds.radius * 1.3;
      axis = array([new Float32Array([
        (middle - reach) * x, (middle - reach) * y, (middle - reach) * z,
        (middle + reach) * x, (middle + reach) * y, (middle + reach) * z,
      ])]);
    }
    model = {
      mesh: array([source.positions, source.normals], source.indices), triangles: source.indices.length,
      edges: array([source.edgePoints], pairs), edgeIndices: pairs.length, axis, buffers,
    };
  }

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  }

  function draw() {
    frame = 0;
    if (gl.isContextLost()) return;
    resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(...background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (model && sphere && resources) {
      const clip = clipMatrix(camera, sphere.center, sphere.radius, canvas.width, canvas.height);
      const { right, up, eye } = cameraBasis(camera);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      gl.useProgram(resources.mesh);
      gl.uniformMatrix4fv(resources.meshClip, false, clip);
      gl.uniformMatrix3fv(resources.meshBasis, false, [right[0], up[0], eye[0], right[1], up[1], eye[1], right[2], up[2], eye[2]]);
      gl.uniform3f(resources.meshColor, ...solidColor);
      gl.bindVertexArray(model.mesh);
      gl.drawElements(gl.TRIANGLES, model.triangles, gl.UNSIGNED_INT, 0);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.useProgram(resources.line);
      gl.uniformMatrix4fv(resources.lineClip, false, clip);
      if (showEdges) {
        gl.uniform3f(resources.lineColor, ...edgeColor);
        gl.bindVertexArray(model.edges);
        gl.drawElements(gl.LINES, model.edgeIndices, gl.UNSIGNED_INT, 0);
      }
      if (model.axis) {
        gl.uniform3f(resources.lineColor, ...axisColor);
        gl.bindVertexArray(model.axis);
        gl.drawArrays(gl.LINES, 0, 2);
      }
      gl.bindVertexArray(null);
    }
    canvas.dataset.frames = String(++drawn);
    canvas.dataset.camera = JSON.stringify({
      azimuth: Number(camera.azimuth.toFixed(3)), elevation: Number(camera.elevation.toFixed(3)),
      zoom: Number(camera.zoom.toFixed(4)), panX: Number(camera.panX.toFixed(4)), panY: Number(camera.panY.toFixed(4)),
    });
    canvas.dataset.triangles = String(model ? model.triangles / 3 : 0);
  }

  const schedule = () => { frame ||= requestAnimationFrame(draw); };
  const move = (next: OrbitCamera) => { camera = next; schedule(); };
  const device = (event: MouseEvent): [number, number] => {
    const box = canvas.getBoundingClientRect();
    return [2 * (event.clientX - box.left) / box.width - 1, 1 - 2 * (event.clientY - box.top) / box.height];
  };

  resources = build();
  let drag: { id: number; x: number; y: number; panning: boolean } | undefined;
  canvas.addEventListener("pointerdown", event => {
    if (!model) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, panning: event.button !== 0 || event.shiftKey };
    event.preventDefault();
    canvas.focus({ preventScroll: true });
  });
  canvas.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag = { ...drag, x: event.clientX, y: event.clientY };
    const box = canvas.getBoundingClientRect();
    move(drag.panning ? pan(camera, 2 * dx / box.width, -2 * dy / box.height)
      : orbit(camera, -dx * degreesPerPixel, dy * degreesPerPixel));
  });
  const release_ = (event: PointerEvent) => { if (drag?.id === event.pointerId) drag = undefined; };
  canvas.addEventListener("pointerup", release_);
  canvas.addEventListener("pointercancel", release_);
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  canvas.addEventListener("wheel", event => {
    if (!model) return;
    event.preventDefault();
    move(zoomAt(camera, Math.exp(-Math.max(-160, Math.min(160, event.deltaY)) / 350), ...device(event)));
  }, { passive: false });
  canvas.addEventListener("keydown", event => {
    if (!model || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = {
      ArrowLeft: () => orbit(camera, keyStep, 0), ArrowRight: () => orbit(camera, -keyStep, 0),
      ArrowUp: () => orbit(camera, 0, keyStep), ArrowDown: () => orbit(camera, 0, -keyStep),
      "+": () => zoomAt(camera, 1.25), "=": () => zoomAt(camera, 1.25), "-": () => zoomAt(camera, 0.8),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    move(next());
  });
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    model = undefined;
    resources = undefined;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    resources = build();
    if (geometry && sphere) upload(geometry, sphere);
    schedule();
  });
  new ResizeObserver(schedule).observe(canvas);

  return {
    show(next, keepOrientation = false) {
      sphere = modelSphere(next.positions);
      geometry = next;
      upload(next, sphere);
      camera = keepOrientation ? { ...camera, zoom: 1, panX: 0, panY: 0 } : viewCamera("iso");
      schedule();
    },
    clear() {
      geometry = undefined;
      sphere = undefined;
      release();
      schedule();
    },
    setView(name) { move({ ...camera, ...viewCamera(name) }); },
    fit() { move({ ...camera, zoom: 1, panX: 0, panY: 0 }); },
    setEdges(visible) {
      showEdges = visible;
      schedule();
    },
  };
}
