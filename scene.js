const threePackage = 'https://cdn.jsdelivr.net/npm/three@0.179.1';

export function simulatedSpeed(progress, horizontalAim) {
  return 29 + progress * 41 + horizontalAim * 2;
}

export async function startAirflow({
  canvas: airflowCanvas, view, reducedMotion, measureViewport, applyFlightWindow,
  getCategory, createFlightTween, onTelemetry, onLoadProgress, onStatus
}) {
  const { aim } = view;
  const rendererOptions = { antialias: true, alpha: true, powerPreference: 'high-performance' };
  const context = airflowCanvas.getContext('webgl2', rendererOptions) ||
    airflowCanvas.getContext('webgl2', { ...rendererOptions, powerPreference: 'default' }) ||
    airflowCanvas.getContext('webgl2', { alpha: true, antialias: false });
  if (!context) throw new Error('WebGL 2 is unavailable');
  const [THREE, { GLTFLoader }, { mergeGeometries }] = await Promise.all([
    import(`${threePackage}/+esm`),
    import(`${threePackage}/examples/jsm/loaders/GLTFLoader.js/+esm`),
    import(`${threePackage}/examples/jsm/utils/BufferGeometryUtils.js/+esm`)
  ]);
  const { clamp, damp } = THREE.MathUtils;
  const renderer = new THREE.WebGLRenderer({ canvas: airflowCanvas, context, ...rendererOptions });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, .08, 48);
  const studio = new THREE.Group();
  const model = new THREE.Group();
  const flow = new THREE.Group();
  const w17 = new THREE.Group();
  scene.add(studio);
  studio.add(model);
  model.add(flow, w17);
  w17.visible = false;

  const sky = new THREE.HemisphereLight(0xe9f0f8, 0x30343c, .78);
  const key = new THREE.DirectionalLight(0xf4f8ff, 1.65);
  const fill = new THREE.DirectionalLight(0xe2ebf4, .65);
  const rimLight = new THREE.DirectionalLight(0xe4f2ff, 1.3);
  key.position.set(-4, 7, 4);
  fill.position.set(-5, 3, -2);
  rimLight.position.set(2, 6, -4);
  scene.add(sky, key, fill, rimLight);

  function lightStudio() {
    // Broad overhead panels give the original metallic paint soft reflections.
    const lightRig = new THREE.Scene();
    lightRig.background = new THREE.Color(0x333b43);
    for (const [x, y, z, width, height, intensity] of [
      [-1, 6, 2, 10, 3, 2.2],
      [1, 4, -4, 8, 2, 1.7],
      [-6, 3, 0, 3, 4, 1.0]
    ]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xe9f3ff).multiplyScalar(intensity),
        toneMapped: false
      }));
      panel.position.set(x, y, z);
      panel.lookAt(0, 0, 0);
      lightRig.add(panel);
    }
    const generator = new THREE.PMREMGenerator(renderer);
    const nextEnvironment = generator.fromScene(lightRig, .03, .1, 50, { size: 128 });
    studioEnvironment?.dispose();
    studioEnvironment = nextEnvironment;
    scene.environment = studioEnvironment.texture;
    generator.dispose();
    lightRig.children.forEach(panel => {
      panel.geometry.dispose();
      panel.material.dispose();
    });
  }
  let studioEnvironment;
  lightStudio();

  const studioFloor = new THREE.Mesh(new THREE.PlaneGeometry(62, 62), new THREE.ShaderMaterial({
    uniforms: {
      floorTone: { value: new THREE.Color() },
      spillTone: { value: new THREE.Color() },
      shadowTone: { value: new THREE.Color() },
      turn: { value: 0 },
      strength: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 floorPosition;
      void main() {
        floorPosition = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 floorTone;
      uniform vec3 spillTone;
      uniform vec3 shadowTone;
      uniform float turn;
      uniform float strength;
      varying vec2 floorPosition;

      float softEllipse(vec2 delta, vec2 size) {
        vec2 scaled = delta / size;
        return exp(-dot(scaled, scaled));
      }

      float hash(vec2 p) {
        vec3 q = fract(p.xyx * .1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }

      float grain(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        vec2 t = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(cell), hash(cell + vec2(1, 0)), t.x),
          mix(hash(cell + vec2(0, 1)), hash(cell + 1.0), t.x), t.y);
      }

      void main() {
        vec2 p = floorPosition;
        float c = cos(turn), s = sin(turn);
        vec2 carSpace = mat2(c, -s, s, c) * p;
        vec2 wheels = vec2(carSpace.x, abs(carSpace.y));
        float front = softEllipse(wheels - vec2(-1.87, 1.01), vec2(.56, .40));
        float rear = softEllipse(wheels - vec2(2.52, .96), vec2(.59, .43));
        float underbody = softEllipse(carSpace - vec2(.02, .12), vec2(2.9, 1.0));
        float penumbra = softEllipse(carSpace - vec2(-.18, .24), vec2(3.55, 1.45));
        float shadow = min(.97, penumbra * .32 + max(max(front, rear) * .84, underbody * .67));
        float spill = softEllipse(p - vec2(-.1, -3.1), vec2(5.3, 6.6));
        vec2 detail = p * 23.0;
        float surface = (grain(p * 7.2) - .5) * .12
          + (grain(detail) - .5) * .11 * (1.0 - smoothstep(.4, 1.4, length(fwidth(detail))))
          + (hash(gl_FragCoord.xy) - .5) * .04;
        surface *= 1.0 - .55 * smoothstep(.12, .52, floorTone.r);
        vec3 graphite = mix(floorTone, spillTone, spill) * (1.0 + surface);
        float horizon = 1.0 - smoothstep(4.2, 15.0, length(p));
        gl_FragColor = vec4(mix(graphite, shadowTone, shadow), horizon * strength);
        #include <colorspace_fragment>
      }`
  }));
  studioFloor.rotation.x = -Math.PI / 2;
  studioFloor.visible = false;
  studio.add(studioFloor);

  const wireMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: .73, depthWrite: false });


  const curve = (points, closed = false) => new THREE.CatmullRomCurve3(
    points.map(point => new THREE.Vector3(...point)), closed
  );
  const lineGeometry = points => new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(points, 3));

  function makeTruss() {
    const vertices = [];
    const frames = Array.from({ length: 10 }, (_, index) => {
      const x = index * .47 - 2.115;
      const y = .24 + .36 * Math.sin(index / 9 * Math.PI);
      return [[x, -.57, -.76], [x, -.57, .76], [x, y, -.58], [x, y, .58]];
    });

    frames.forEach((frame, index) => {
      for (const [a, b] of [[0, 1], [0, 2], [1, 3], [2, 3]]) vertices.push(...frame[a], ...frame[b]);
      const next = frames[index + 1];
      if (!next) return;
      for (let joint = 0; joint < frame.length; joint++) vertices.push(...frame[joint], ...next[joint]);
      for (const [a, b] of (index % 2 ? [[0, 2], [1, 3], [2, 3], [1, 0]] : [[2, 0], [3, 1], [3, 2], [0, 1]])) {
        vertices.push(...frame[a], ...next[b]);
      }
    });
    return vertices;
  }

  function makeRotor() {
    const vertices = [];
    const count = 48;
    const rings = [[1.64, -.8], [1.75, -.58], [1.75, .62], [1.62, .81], [1.52, .64], [.4, .34], [.25, .66]];
    const step = Math.PI * 2 / count;
    const ringPoint = (radius, depth, angle) => [radius * Math.cos(angle), radius * Math.sin(angle), depth];

    rings.forEach(([radius, depth], ring) => {
      for (let point = 0; point < count; point++) {
        const angle = point * step;
        const start = ringPoint(radius, depth, angle);
        vertices.push(...start, ...ringPoint(radius, depth, angle + step));
        if ((ring < 4 || ring === 5) && point % 3 === 0) vertices.push(...start, ...ringPoint(...rings[ring + 1], angle));
      }
    });

    for (let blade = 0; blade < 12; blade++) {
      const startAngle = blade * Math.PI / 6;
      for (let section = 0; section < 8; section++) {
        const t = section / 8;
        const crossSection = progress => {
          const radius = .39 + progress * 1.12;
          const angle = startAngle + .41 * progress;
          return [ringPoint(radius, -.15 + progress * .2, angle),
            ringPoint(radius, .36 - progress * .39, angle + .26 - progress * .09)];
        };
        const [first, second] = crossSection(t);
        const [nextFirst, nextSecond] = crossSection((section + 1) / 8);
        vertices.push(...first, ...second, ...first, ...nextFirst, ...second, ...nextSecond);
      }
    }
    return vertices;
  }

  const outlines = { cfd: [], structures: makeTruss(), propulsion: makeRotor() };
  const length = Math.max(...Object.values(outlines).map(outline => outline.length));
  const targets = Object.fromEntries(Object.entries(outlines).map(([category, outline]) => {
    const values = new Float32Array(length);
    values.set(outline);
    if (!outline.length) return [category, values];
    // Unused segments collapse onto existing points so each mesh shares one buffer.
    for (let offset = outline.length; offset < length; offset += 6) {
      const point = offset % outline.length;
      for (let axis = 0; axis < 3; axis++) values[offset + axis] = values[offset + 3 + axis] = outline[point + axis];
    }
    return [category, values];
  }));

  let category = getCategory();
  let destination = targets[category];
  const source = new Float32Array(length);
  const wire = new THREE.BufferAttribute(destination.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  const wireGeometry = new THREE.BufferGeometry().setAttribute('position', wire);
  wireGeometry.setDrawRange(0, outlines[category].length / 3);
  const wireframe = new THREE.LineSegments(wireGeometry, wireMaterial);
  wireframe.frustumCulled = false;
  model.add(wireframe);
  wireframe.renderOrder = 2;


  const streamlines = [];
  for (const side of [-1, 1]) {
    for (const offset of [-.024, -.008, .008, .024, 0]) {
      streamlines.push(curve([
        [-7.0, -.39 + offset, side * (.34 + offset)],
        [-3.52, -.33 + offset, side * (.38 + offset)],
        [-2.67, -.09 + offset, side * (.43 + offset)],
        [-1.52, .20 + offset, side * (.46 + offset)],
        [-.62, .42 + offset, side * (.39 + offset)],
        [-.05, .58 + offset, side * (.36 + offset)],
        [.64, .53 + offset, side * (.46 + offset)],
        [1.55, .37 + offset, side * (.53 + offset)],
        [2.55, .55 + offset, side * (.57 + offset)],
        [3.32, .54 + offset, side * (.59 + offset)],
        [5.0, .51 + offset, side * (.61 + offset)],
        [8.1, .52 + offset, side * (.63 + offset)]
      ]));
      streamlines.push(curve([
        [-7.0, -.49 + offset, side * (.63 + offset)],
        [-3.51, -.38 + offset, side * (.65 + offset)],
        [-2.45, -.19 + offset, side * (.62 + offset)],
        [-1.43, -.16 + offset, side * (.95 + offset)],
        [-.65, -.19 + offset, side * (1.20 + offset)],
        [.22, -.28 + offset, side * (1.29 + offset)],
        [1.10, -.24 + offset, side * (1.31 + offset)],
        [1.95, -.03 + offset, side * (1.40 + offset)],
        [2.70, .25 + offset, side * (1.39 + offset)],
        [3.35, .34 + offset, side * (1.23 + offset)],
        [5.0, .34 + offset, side * (1.00 + offset)],
        [8.1, .34 + offset, side * (.91 + offset)]
      ]));
    }
  }

  const filaments = streamlines.map((path, lane) => {
    path.arcLengthDivisions = 320;
    const haze = lane % 10 >= 8;
    const tube = new THREE.TubeGeometry(path, 144, haze ? .066 : .010, 8, false);
    const count = tube.attributes.position.count;
    tube.setAttribute('phase', new THREE.Float32BufferAttribute(new Float32Array(count).fill(lane * .39), 1));
    tube.setAttribute('rate', new THREE.Float32BufferAttribute(new Float32Array(count).fill(1 / path.getLength()), 1));
    tube.setAttribute('density', new THREE.Float32BufferAttribute(new Float32Array(count).fill(haze ? .54 : .85), 1));
    return tube;
  });
  const flowGeometry = mergeGeometries(filaments);
  filaments.forEach(filament => filament.dispose());
  const smokeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      ink: { value: new THREE.Color() },
      travel: { value: 0 },
      opacity: { value: .36 }
    },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float phase;
      attribute float rate;
      attribute float density;
      uniform float travel;
      varying float along;
      varying float drift;
      varying float weight;
      varying vec3 viewNormal;
      varying vec3 viewPosition;
      void main() {
        along = uv.x;
        weight = density;
        drift = 6.283185 * (2.0 * along - travel * rate) + phase;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        viewPosition = -view.xyz;
        viewNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform vec3 ink;
      uniform float opacity;
      varying float along;
      varying float drift;
      varying float weight;
      varying vec3 viewNormal;
      varying vec3 viewPosition;
      void main() {
        float ends = smoothstep(0.0, 0.14, along) * smoothstep(0.0, 0.14, 1.0 - along);
        float facing = clamp(dot(normalize(viewNormal), normalize(viewPosition)), 0.0, 1.0);
        float softEdge = pow(facing, 2.4);
        float pulse = 0.87 + 0.13 * sin(drift);
        gl_FragColor = vec4(ink, opacity * ends * softEdge * pulse * weight);
        #include <colorspace_fragment>
      }`
  });
  const smoke = new THREE.Mesh(flowGeometry, smokeMaterial);
  smoke.renderOrder = 1;
  flow.add(smoke);

  const flightPath = curve([[-7.55, 2.37, 5.9], [-6.55, 3.85, 6.18], [-4.32, 5.84, 6.39],
    [-.38, 7.9, 5.22], [3.64, 6.64, 4.7], [5.85, 3.25, 5.18], [7.48, 1.38, 4.48]]);
  const targetPath = curve([[-.08, -.03, 0], [-.03, .03, 0], [.08, .02, 0], [.25, .06, 0],
    [.62, -.09, 0], [.86, -.14, 0], [1.25, -.30, 0]]);
  const gaze = new THREE.Vector3();
  const cameraOrbit = new THREE.Spherical();
  let viewPitch = 0;
  const flight = { progress: view.scrollProgress };
  let flightTween;
  let flowTravel = 0;
  let ambient = 0;
  let morphStart = 0;
  let frame = 0;
  let previousTime = 0;

  const nightColor = new THREE.Color(0x8df1ff);
  const dayColor = new THREE.Color(0x496b83);
  const dayAmbient = new THREE.Color(0x386379);
  const nightSmoke = new THREE.Color(0xa9cbd7);
  const daySmoke = new THREE.Color(0x647885);
  const blueprintRim = new THREE.Color(0xe4f2ff);
  const renderRim = new THREE.Color(0xfafcff);
  const darkFloor = new THREE.Color(0x22292e);
  const lightFloor = new THREE.Color(0xaab5bd);
  const darkSpill = new THREE.Color(0x4a5357);
  const lightSpill = new THREE.Color(0xe6ebee);
  const darkShadow = new THREE.Color(0x080b0d);
  const lightShadow = new THREE.Color(0x57636b);
  const fitVertices = [];
  let vehicleState = 'loading';
  let hasLiveFrame = false;
  const contourMaterial = new THREE.LineBasicMaterial({ color: 0xa5d9ef, transparent: true, opacity: .17, depthWrite: false });

  const orbit = { pitch: 0, yaw: -.49 };
  const spin = { pitch: 0, yaw: 0 };
  let drag;
  model.rotation.set(orbit.pitch, orbit.yaw, 0);
  const homeRotation = model.quaternion.clone();
  const fitCamera = new THREE.PerspectiveCamera();
  const projected = new THREE.Vector3();

  function reportStatus() {
    const loading = category === 'cfd' && vehicleState === 'loading' && !context.isContextLost();
    onStatus(category, loading, hasLiveFrame);
  }

  async function loadW17() {
    let dracoLoader;
    try {
      const { DRACOLoader } = await import(`${threePackage}/examples/jsm/loaders/DRACOLoader.js/+esm`);
      dracoLoader = new DRACOLoader()
        .setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.179.1/examples/jsm/libs/draco/gltf/');
      const loader = new GLTFLoader().setDRACOLoader(dracoLoader);
      const gltf = await loader.loadAsync('assets/w17-optimized.glb?v=bee4f26dd381', event => {
        if (event.lengthComputable && event.total) {
          onLoadProgress(event.loaded / event.total);
        }
      });
      const car = new THREE.Group();
      // The exported car faces +Z. Align it with the tunnel's -X inlet.
      car.rotation.y = -Math.PI / 2;
      car.add(gltf.scene);
      const bounds = new THREE.Box3().setFromObject(car, true);
      if (bounds.isEmpty()) throw new Error('The W17 model has no renderable bounds');
      const vehicleSize = bounds.getSize(new THREE.Vector3());
      const vehicleScale = 6.96 / vehicleSize.x;
      w17.scale.setScalar(vehicleScale);
      car.position.sub(bounds.getCenter(new THREE.Vector3()));
      vehicleSize.multiplyScalar(vehicleScale);
      studioFloor.position.y = -.5 * vehicleSize.y - .012;
      car.updateMatrixWorld(true);

      const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      gltf.scene.traverse(mesh => {
        if (!mesh.isMesh) return;
        const positions = mesh.geometry.getAttribute('position');
        const stride = Math.max(1, Math.floor(positions.count / 240));
        // Sample the true silhouette so empty corners of the bounds do not shrink the car.
        for (let vertex = 0; vertex < positions.count; vertex += stride) {
          fitVertices.push(new THREE.Vector3().fromBufferAttribute(positions, vertex)
            .applyMatrix4(mesh.matrixWorld).multiplyScalar(vehicleScale).applyQuaternion(homeRotation));
        }
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) {
          for (const map of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap]) {
            if (map) map.anisotropy = anisotropy;
          }
          if (/^mercedes_paint2?\./i.test(material.name)) {
            material.roughness = .42;
            material.specularIntensity = .78;
          }
        }
        if (materials.some(material => /^mercedes_paint2?\./i.test(material.name))) {
          const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 22), contourMaterial);
          mesh.add(edges);
        }
      });
      w17.add(car);
      vehicleState = 'ready';
      onLoadProgress(null);
      resizeAirflow();
    } catch (error) {
      console.warn('W17 model could not be loaded.', error);
      vehicleState = 'error';
      onLoadProgress(null);
    } finally {
      dracoLoader?.dispose();
    }
    reportStatus();
    wakeAirflow();
  }

  function setSceneCategory(next) {
    if (next === category) return;
    category = next;
    reportStatus();
    source.set(wire.array);
    destination = targets[category];
    wireGeometry.setDrawRange(0, wire.count);
    morphStart = performance.now();
    wakeAirflow();
  }

  function fitFlightWindow() {
    const { bounds, width, height } = measureViewport();
    const departure = clamp(-bounds.top / (bounds.height * .88), 0, 1);
    ambient = departure * departure * (3 - 2 * departure);
    const compact = bounds.width <= 740;
    const studioFocus = bounds.top + bounds.height * (compact ? .53 : .488);
    const focus = THREE.MathUtils.lerp(studioFocus, height * .52, ambient);
    const centerX = compact ? 0 : bounds.width * -.023 * (1 - ambient);
    camera.setViewOffset(width, height, centerX, height * .5 - focus, width, height);
    const top = Math.max(0, bounds.top) * (1 - ambient);
    const bottom = Math.max(0, height - bounds.bottom) * (1 - ambient);
    const clipPath = 'inset(' + top + 'px ' + Math.max(0, width - bounds.right) + 'px ' + bottom +
      'px ' + Math.max(0, bounds.left) + 'px round var(--radius))';
    applyFlightWindow(clipPath, 1 - ambient * (width <= 740 ? .90 : .81));
    wakeAirflow();
  }

  function drawFrame(time) {
    frame = 0;
    if (document.hidden || context.isContextLost()) return;
    const moving = !reducedMotion.matches;
    if (!moving && flightTween) configureFlight();
    const delta = Math.min(.05, (time - previousTime) / 1000 || .016);
    const { studioBlend: blend, scrollProgress } = view;
    previousTime = time;
    wireMaterial.color.copy(nightColor).lerp(dayColor, blend).lerp(dayAmbient, blend * ambient);
    rimLight.color.copy(blueprintRim).lerp(renderRim, blend);
    rimLight.intensity = 1.3 + blend * .52;
    sky.intensity = .78 + blend * .48;
    key.intensity = 1.65 + blend * .7;
    scene.environmentIntensity = .87 + blend * .31;
    contourMaterial.opacity = .07 - blend * .04;
    smokeMaterial.uniforms.ink.value.copy(nightSmoke).lerp(daySmoke, blend);
    studioFloor.material.uniforms.floorTone.value.copy(darkFloor).lerp(lightFloor, blend);
    studioFloor.material.uniforms.spillTone.value.copy(darkSpill).lerp(lightSpill, blend);
    studioFloor.material.uniforms.shadowTone.value.copy(darkShadow).lerp(lightShadow, blend);

    if (!flightTween && moving) flight.progress = damp(flight.progress, scrollProgress, 4, delta);
    const progress = moving ? clamp(flight.progress, 0, 1) : 0;
    flightPath.getPoint(progress, camera.position);
    targetPath.getPoint(progress, gaze);
    if (moving) {
      gaze.x += aim.x * .17 * (1 - ambient);
      gaze.y -= aim.y * .14 * (1 - ambient);
    }
    if (moving && !drag) {
      orbit.pitch = clamp(orbit.pitch + spin.pitch * delta, -1.22, 1.22);
      orbit.yaw += spin.yaw * delta;
      spin.pitch = damp(spin.pitch, 0, 6, delta);
      spin.yaw = damp(spin.yaw, 0, 6, delta);
    }
    const nextPitch = orbit.pitch + (moving ? aim.y * .11 : 0);
    const nextYaw = orbit.yaw + (moving ? aim.x * .14 : 0);
    viewPitch = moving ? damp(viewPitch, nextPitch, 11, delta) : nextPitch;
    model.rotation.y = moving ? damp(model.rotation.y, nextYaw, 11, delta) : nextYaw;
    cameraOrbit.setFromVector3(camera.position.sub(gaze));
    cameraOrbit.phi = clamp(cameraOrbit.phi - viewPitch, .14, Math.PI / 2 - .045);
    camera.position.setFromSpherical(cameraOrbit).add(gaze);
    camera.lookAt(gaze);
    const bearing = Math.atan2(camera.position.x - gaze.x, camera.position.z - gaze.z);
    const yaw = Math.atan2(Math.sin(bearing - model.rotation.y), Math.cos(bearing - model.rotation.y));
    const pitch = Math.atan2(camera.position.y - gaze.y, Math.hypot(gaze.x - camera.position.x, gaze.z - camera.position.z));
    onTelemetry(moving ? progress : scrollProgress, THREE.MathUtils.radToDeg(yaw),
      THREE.MathUtils.radToDeg(pitch));

    if (morphStart) {
      const amount = moving ? clamp((time - morphStart) / 880, 0, 1) : 1;
      const ease = amount * amount * (3 - 2 * amount);
      for (let value = 0; value < length; value++) wire.array[value] = source[value] + (destination[value] - source[value]) * ease;
      wire.needsUpdate = true;
      if (amount === 1) {
        wireGeometry.setDrawRange(0, outlines[category].length / 3);
        morphStart = 0;
      }
    }

    w17.visible = category === 'cfd' && vehicleState === 'ready' && (!moving || !morphStart || time - morphStart > 420);
    flow.visible = studioFloor.visible = w17.visible;
    smokeMaterial.uniforms.opacity.value = .31 - blend * .11;
    studioFloor.material.uniforms.turn.value = model.rotation.y;
    studioFloor.material.uniforms.strength.value = 1 - ambient;
    if (moving) flowTravel += delta * simulatedSpeed(progress, aim.x) * .058;
    smokeMaterial.uniforms.travel.value = flowTravel;
    renderer.render(scene, camera);

    const live = category !== 'cfd' || (vehicleState === 'ready' && (w17.visible || hasLiveFrame));
    if (live !== hasLiveFrame) {
      hasLiveFrame = live;
      reportStatus();
    }

    const settling = Math.abs(spin.pitch) + Math.abs(spin.yaw) > .02;
    const fallbackFlight = !flightTween && Math.abs(progress - scrollProgress) > .002;
    if (moving && (view.heroVisible || drag || morphStart || settling || fallbackFlight)) wakeAirflow();
  }

  function wakeAirflow() {
    if (!frame && !document.hidden && !context.isContextLost()) frame = requestAnimationFrame(drawFrame);
  }

  function configureFlight() {
    flightTween?.scrollTrigger?.kill();
    flightTween?.kill();
    flightTween = undefined;
    spin.pitch = spin.yaw = 0;
    flight.progress = view.scrollProgress;
    if (!reducedMotion.matches) flightTween = createFlightTween(flight, wakeAirflow);
    fitFlightWindow();
  }

  function beginDrag(id, x, y) {
    if (!hasLiveFrame || drag || context.isContextLost()) return false;
    drag = { id, x, y, time: performance.now() };
    spin.pitch = spin.yaw = 0;
    wakeAirflow();
    return true;
  }

  function moveDrag(id, x, y) {
    if (drag?.id !== id) return;
    const now = performance.now();
    const seconds = Math.max(.012, (now - drag.time) / 1000);
    const pitch = (y - drag.y) * .007;
    const yaw = (x - drag.x) * .007;
    orbit.pitch = clamp(orbit.pitch + pitch, -1.22, 1.22);
    orbit.yaw += yaw;
    spin.pitch = clamp(pitch / seconds, -4, 4);
    spin.yaw = clamp(yaw / seconds, -5, 5);
    drag = { id, x, y, time: now };
    wakeAirflow();
  }

  function endDrag(id, released) {
    if (drag?.id !== id) return false;
    if (!released || reducedMotion.matches || performance.now() - drag.time > 85) spin.pitch = spin.yaw = 0;
    drag = undefined;
    wakeAirflow();
    return true;
  }

  function inspectWithKey(key) {
    if (key === 'ArrowLeft' || key === 'ArrowRight') orbit.yaw += key === 'ArrowLeft' ? -.16 : .16;
    else orbit.pitch = clamp(orbit.pitch + (key === 'ArrowUp' ? -.13 : .13), -1.22, 1.22);
    wakeAirflow();
  }

  function fitVehicle(width, height) {
    if (!fitVertices.length) return Math.min(.98, .17 + camera.aspect * .68);
    fitCamera.copy(camera);
    fitCamera.clearViewOffset();
    flightPath.getPoint(0, fitCamera.position);
    fitCamera.lookAt(targetPath.getPoint(0));
    fitCamera.updateMatrixWorld();
    const { heroWidth, heroHeight } = measureViewport();
    const targetWidth = 2 * (heroWidth <= 740 ? .87 : .82) * heroWidth / width;
    const availableHeight = heroHeight * .54;
    const targetHeight = 2 * availableHeight / height;
    let min = .1;
    let max = 1.65;
    for (let iteration = 0; iteration < 12; iteration++) {
      const scale = (min + max) / 2;
      let left = Infinity;
      let right = -Infinity;
      let top = -Infinity;
      let bottom = Infinity;
      for (const vertex of fitVertices) {
        projected.copy(vertex).multiplyScalar(scale).project(fitCamera);
        left = Math.min(left, projected.x);
        right = Math.max(right, projected.x);
        top = Math.max(top, projected.y);
        bottom = Math.min(bottom, projected.y);
      }
      if (right - left <= targetWidth && top - bottom <= targetHeight) min = scale;
      else max = scale;
    }
    return min;
  }

  function resizeAirflow() {
    const width = airflowCanvas.clientWidth;
    const height = airflowCanvas.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.fov = camera.aspect < .8 ? 58 : 40;
    camera.updateProjectionMatrix();
    studio.scale.setScalar(fitVehicle(width, height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    fitFlightWindow();
  }

  function watchPixelRatio() {
    const resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    resolution.addEventListener('change', watchPixelRatio, { once: true });
    resizeAirflow();
  }

  airflowCanvas.hidden = false;
  reportStatus();

  airflowCanvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    drag = undefined;
    spin.pitch = spin.yaw = 0;
    airflowCanvas.hidden = true;
    hasLiveFrame = false;
    reportStatus();
  });
  airflowCanvas.addEventListener('webglcontextrestored', () => {
    airflowCanvas.hidden = false;
    lightStudio();
    reportStatus();
    resizeAirflow();
  });
  reducedMotion.addEventListener('change', configureFlight);
  configureFlight();
  watchPixelRatio();
  loadW17();
  return { wakeAirflow, fitFlightWindow, resizeAirflow, setSceneCategory, beginDrag, moveDrag, endDrag, inspectWithKey };
}
