(() => {
  "use strict";

  const canvas = document.getElementById("galaxy");
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "high-performance"
  });

  if (!gl) {
    document.body.style.background = "#000";
    throw new Error("WebGL2 tidak tersedia.");
  }

  const TAU = Math.PI * 2;
  const STAR_COUNT = 90000;
  const GAS_COUNT = 900;
  const BRIGHT_COUNT = 900;
  const FAR_COUNT = 1800;
  const armPitch = 16 * Math.PI / 180;
  const pitchFactor = 1 / Math.tan(armPitch);

  let width = 1;
  let height = 1;
  let zoom = 1.25;
  let yaw = -0.08;
  let pitch = 1.082;
  let targetYaw = yaw;
  let targetPitch = pitch;
  let dragging = false;
  let previousX = 0;
  let previousY = 0;
  let startTime = performance.now();
  let lastShooting = 0;
  let shootingStart = -100;
  let shootingStartX = 0;
  let shootingStartY = 0;
  let shootingDirX = -1;
  let shootingDirY = -0.6;
  let shootingSpeed = 2.4;

  const vertexSource = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 aPosition;
    layout(location=1) in vec4 aColor;
    layout(location=2) in float aSize;
    layout(location=3) in float aTwinkle;
    uniform mat4 uMVP;
    uniform float uTime;
    uniform float uPointScale;
    uniform float uLayer;
    out vec4 vColor;
    out float vTwinkle;
    out float vRadius;

    void main() {
      vec3 p = aPosition;
      float r = length(p.xy);
      float innerSpin = (1.0 - smoothstep(0.0, 1.25, r)) * uTime * 0.35;
      float outerSpin = uTime * 0.022;
      float spin = mix(outerSpin, innerSpin, step(0.5, uLayer));
      float cs = cos(spin);
      float sn = sin(spin);
      p.xy = mat2(cs, -sn, sn, cs) * p.xy;
      p.z *= 0.70;

      vec4 clip = uMVP * vec4(p, 1.0);
      gl_Position = clip;
      float scaled = aSize * uPointScale / max(0.35, clip.w);
      if (uLayer < 0.5) gl_PointSize = min(scaled, 4.0);
      else if (uLayer < 1.5) gl_PointSize = min(scaled, 120.0);
      else gl_PointSize = min(scaled, 14.0);
      vColor = aColor;
      vTwinkle = aTwinkle;
      vRadius = r;
    }`;

  const fragmentSource = `#version 300 es
    precision highp float;
    in vec4 vColor;
    in float vTwinkle;
    in float vRadius;
    uniform float uTime;
    uniform float uLayer;
    out vec4 outColor;

    void main() {
      vec2 q = gl_PointCoord * 2.0 - 1.0;
      float d = dot(q, q);
      if (d > 1.0) discard;

      float alpha;
      vec3 rgb = vColor.rgb;
      if (uLayer < 0.5) {
        float sharp = exp(-d * 14.0) + 0.12 * exp(-d * 6.0);
        alpha = sharp * vColor.a * 5.0 * (0.95 + 0.05 * sin(uTime * (2.2 + vTwinkle * 3.5) + vTwinkle * 40.0));
        // Bintang kecil (r < 1.3): kalikan alpha dengan 0.18 dan warnai jingga keemasan
        if (vRadius < 1.3) {
          alpha *= 0.18;
          rgb = vec3(1.0, 0.72, 0.25);
        }
      } else if (uLayer < 1.5) {
        float halo = exp(-d * 0.85) * 0.045 + exp(-d * 2.35) * 0.16;
        float alphaGas = (exp(-d * 5.0) * 0.035 * 6.0 + halo) * vColor.a * (vRadius > 2.0 ? 2.0 : 1.0);
        vec3 gasColor = mix(vColor.rgb, vec3(1.05, 0.80, 0.45), 0.18 * smoothstep(2.5, 0.0, length(vColor.rgb - vec3(1.05, 0.80, 0.45))));
        outColor = vec4(gasColor * alphaGas, alphaGas);
        return;
      } else {
        float glow = exp(-d * 3.0);
        float core = exp(-d * 24.0) * 5.0;
        float sparkle = max(0.0, 1.0 - abs(q.x) * 14.0) * exp(-abs(q.y) * 3.2);
        sparkle += max(0.0, 1.0 - abs(q.y) * 14.0) * exp(-abs(q.x) * 3.2);
        float flicker = 0.82 + 0.18 * sin(uTime * (1.6 + vTwinkle * 2.8) + vTwinkle * 62.0);
        alpha = (glow * 0.35 + core + sparkle * 0.25) * vColor.a * flicker;
      }
      outColor = vec4(rgb * alpha, alpha);
    }`;

  const meteorVertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec2 aPosition;
    uniform mat4 uMVP;
    uniform vec2 uHead;
    uniform vec2 uTail;
    uniform float uAlpha;
    out float vT;

    void main() {
      vT = aPosition.x;
      vec2 pos = mix(uTail, uHead, aPosition.x);
      vec2 dir = normalize(uHead - uTail);
      vec2 perp = vec2(-dir.y, dir.x) * aPosition.y * 0.06;
      gl_Position = uMVP * vec4(pos + perp, 0.15, 1.0);
    }`;

  const meteorFragment = `#version 300 es
    precision highp float;
    in float vT;
    uniform float uAlpha;
    out vec4 outColor;

    void main() {
      float glow = pow(vT, 2.0) * uAlpha;
      vec3 color = mix(vec3(0.55, 0.75, 1.0), vec3(1.0, 1.0, 1.0), vT);
      outColor = vec4(color * glow, glow);
    }`;

  const backgroundVertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec2 aPosition;
    void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`;

  const backgroundFragment = `#version 300 es
    precision highp float;
    uniform vec2 uResolution;
    uniform float uTime;
    out vec4 outColor;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / uResolution;
      vec3 color = vec3(0.0006, 0.0016, 0.007);
      float grain = hash(gl_FragCoord.xy) * 0.0012;
      outColor = vec4(color + grain, 1.0);
    }`;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || "Shader gagal dikompilasi.");
    }
    return shader;
  }

  function program(vertex, fragment) {
    const result = gl.createProgram();
    gl.attachShader(result, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(result, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(result) || "Program gagal ditautkan.");
    }
    return result;
  }

  const pointProgram = program(vertexSource, fragmentSource);
  const meteorProgram = program(meteorVertex, meteorFragment);
  const bgProgram = program(backgroundVertex, backgroundFragment);

  const pointUniforms = {
    mvp: gl.getUniformLocation(pointProgram, "uMVP"),
    time: gl.getUniformLocation(pointProgram, "uTime"),
    pointScale: gl.getUniformLocation(pointProgram, "uPointScale"),
    layer: gl.getUniformLocation(pointProgram, "uLayer")
  };
  const meteorUniforms = {
    mvp: gl.getUniformLocation(meteorProgram, "uMVP"),
    head: gl.getUniformLocation(meteorProgram, "uHead"),
    tail: gl.getUniformLocation(meteorProgram, "uTail"),
    alpha: gl.getUniformLocation(meteorProgram, "uAlpha")
  };
  const bgUniforms = {
    time: gl.getUniformLocation(bgProgram, "uTime")
  };

  function fastNormal() {
    return (Math.random() + Math.random() + Math.random() + Math.random() - 2.0) * 1.08;
  }

  function expRadius(scale, max) {
    return Math.min(max, -Math.log(Math.max(0.00001, 1 - Math.random())) * scale);
  }

  function armPosition(index, count, gas) {
    const arm = index % 4;
    const mainArm = arm < 2;
    const r = expRadius(mainArm ? 2.15 : 1.65, 9.2);
    const theta = (mainArm ? arm * Math.PI : (arm - 2) * Math.PI + 0.72) + pitchFactor * Math.log(r + 0.32);
    // Perbesar sebaran acak sekitar 2x; 30% bintang ekstra 4x
    let spreadMult = 2.0;
    if (Math.random() < 0.30) spreadMult = 4.0;
    const spread = (0.065 + r * 0.030) * (gas ? 2.3 : 1.0) * 2.5 * spreadMult;
    const radial = fastNormal() * spread * 0.70;
    const tangential = fastNormal() * spread;
    const x = Math.cos(theta) * (r + radial) - Math.sin(theta) * tangential;
    const y = Math.sin(theta) * (r + radial) + Math.cos(theta) * tangential;
    return { x, y, z: fastNormal() * (0.022 + r * 0.010), r, theta, mainArm };
  }

  function colorFor(r, theta, bright) {
    const core = Math.exp(-r * 1.45);
    const nebula = Math.max(0, Math.sin(theta * 3.2 + r * 2.8) - 0.65);
    const dust = Math.max(0, Math.cos(theta * 2.0 + r * 1.4) * 0.35);
    const blue = Math.min(1.0, r / 4.4);

    let red = (0.40 + core * 0.32 + nebula * 0.38) * (1.0 - dust * 0.55);
    let green = (0.44 + core * 0.22 - blue * 0.18) * (1.0 - dust * 0.60);
    let blueChannel = (0.72 + core * 0.10 + blue * 0.28 + nebula * 0.18) * (1.0 - dust * 0.65);

    if (bright) {
      red = Math.min(1.65, red * 1.40);
      green = Math.min(1.55, green * 1.30);
      blueChannel = Math.min(1.85, blueChannel * 1.30);
    }
    return [red, green, blueChannel];
  }

  function makeCloud(count, layer) {
    const data = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) {
      let p;
      if (Math.random() < 0.22) {
        const r = Math.pow(Math.random(), 1.85) * 1.30;
        const a = Math.random() * TAU;
        p = { x: Math.cos(a) * r, y: Math.sin(a) * r, z: fastNormal() * 0.045, r, theta: a };
      } else {
        p = armPosition(i, count, layer === 1);
        if (layer === 1 && p.r > 1.8 && i % 67 === 0) {
          const r = p.r + fastNormal() * 0.38;
          const a = p.theta + fastNormal() * 0.34;
          p = {
            x: Math.cos(a) * r,
            y: Math.sin(a) * r,
            z: p.z + fastNormal() * 0.06,
            r,
            theta: a,
            mainArm: p.mainArm
          };
        }
      }

      let color = colorFor(p.r, p.theta, layer === 2);
      if (layer === 1) {
        let red, green, blueChannel;
        if (p.r < 1.35) {
          const t = p.r / 1.35;
          red = 1.08 - t * 0.18;
          green = 0.84 - t * 0.22;
          blueChannel = 0.42 + t * 0.24;
        } else {
          const pinkMagenta = 0.38 + 0.34 * Math.abs(Math.sin(p.theta * 2.8 + p.r * 1.9));
          red = 0.58 + pinkMagenta * 0.78;
          green = 0.34 + pinkMagenta * 0.16;
          blueChannel = 0.52 + pinkMagenta * 0.95;
        }
        if (p.r > 1.8 && i % 67 === 0) {
          red = 1.0;
          green = 0.35;
          blueChannel = 0.65;
        }
        color = [
          Math.max(0.0, Math.min(1.25, red)),
          Math.max(0.0, Math.min(1.05, green)),
          Math.max(0.0, Math.min(1.25, blueChannel))
        ];
      }

      const offset = i * 9;
      data[offset] = p.x;
      data[offset + 1] = p.y;
      data[offset + 2] = p.z;
      data[offset + 3] = color[0];
      data[offset + 4] = color[1];
      data[offset + 5] = color[2];
      if (layer === 1) {
        data[offset + 6] = 0.05;
        data[offset + 7] = 70.0 + Math.random() * 60.0;
      } else if (layer === 2) {
        data[offset + 6] = 0.5 + Math.random() * 0.25;
        data[offset + 7] = 2.6 + Math.random() * 3.4;
      } else if (layer === 0 && i < 1800) {
        data[offset + 6] = 0.32 + Math.random() * 0.18;
        data[offset + 7] = 1.0 + Math.random() * 1.4;
      } else {
        data[offset + 6] = 0.45 + Math.random() * 0.30;
        data[offset + 7] = 0.75 + Math.random() * 1.4;
      }
      data[offset + 8] = Math.random();
    }
    return data;
  }

  function makeFar() {
    const data = new Float32Array(FAR_COUNT * 9);
    const R = 45.0;
    for (let i = 0; i < FAR_COUNT; i++) {
      // Titik acak merata di permukaan bola berjari-jari 45 (seluruh arah)
      const u = Math.random() * 2.0 - 1.0; // cos theta
      const phi = Math.random() * TAU;
      const s = Math.sqrt(1.0 - u * u);
      const offset = i * 9;
      data[offset] = s * Math.cos(phi) * R;
      data[offset + 1] = s * Math.sin(phi) * R;
      data[offset + 2] = u * R;
      data[offset + 3] = 0.70 + Math.random() * 0.55;
      data[offset + 4] = 0.82 + Math.random() * 0.42;
      data[offset + 5] = 0.94 + Math.random() * 0.26;
      data[offset + 6] = 0.50 + Math.random() * 0.38;
      data[offset + 7] = 1.0 + Math.random() * 1.4;
      data[offset + 8] = Math.random();
    }
    return data;
  }

  function createBatch(data) {
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = 9 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 7 * 4);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 8 * 4);
    gl.bindVertexArray(null);
    return { vao, count: data.length / 9 };
  }

  const farBatch = createBatch(makeFar());
  const gasBatch = createBatch(makeCloud(GAS_COUNT, 1));
  const brightBatch = createBatch(makeCloud(BRIGHT_COUNT, 2));
  const starBatch = createBatch(makeCloud(STAR_COUNT, 0));

  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  const quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const meteorQuad = gl.createVertexArray();
  gl.bindVertexArray(meteorQuad);
  const meteorBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, meteorBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    0, -1,
    1, -0.2,
    0,  1,
    0,  1,
    1, -0.2,
    1,  0.2
  ]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  function identity() {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }

  function multiply(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }

  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2);
    const range = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (near + far) * range, -1, 0, 0, near * far * range * 2, 0]);
  }

  function translate(z) {
    const m = identity();
    m[14] = z;
    return m;
  }

  function rotateX(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
  }

  function rotateZ(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1);
    width = Math.floor(innerWidth * dpr);
    height = Math.floor(innerHeight * dpr);
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
  }

  function drawBatch(batch, layer, time, mvp) {
    gl.uniform1f(pointUniforms.layer, layer);
    gl.uniform1f(pointUniforms.time, time);
    gl.uniform1f(pointUniforms.pointScale, height * 0.82);
    gl.uniformMatrix4fv(pointUniforms.mvp, false, mvp);
    gl.bindVertexArray(batch.vao);
    gl.drawArrays(gl.POINTS, 0, batch.count);
  }

  function render(now) {
    const time = (now - startTime) * 0.001;
    yaw += (targetYaw - yaw) * 0.08;
    pitch += (targetPitch - pitch) * 0.08;

    gl.disable(gl.BLEND);
    gl.useProgram(bgProgram);
    gl.uniform1f(bgUniforms.time, time);
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const aspect = width / height;
    const projection = perspective(48 * Math.PI / 180, aspect, 0.1, 100);
    const view = multiply(translate(-15.4 / zoom), multiply(rotateX(pitch), rotateZ(yaw + time * 0.024)));
    const mvp = multiply(projection, view);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(pointProgram);

    drawBatch(gasBatch, 1, time, mvp);
    drawBatch(farBatch, 0, time * 0.13, mvp);
    drawBatch(starBatch, 0, time, mvp);
    drawBatch(brightBatch, 2, time, mvp);

    if (now - lastShooting > 6500 + Math.random() * 8000) {
      lastShooting = now;
      shootingStart = time;
      shootingStartX = 3.6 + Math.random() * 2.2;
      shootingStartY = 2.4 + Math.random() * 1.6;
      const angle = 2.3 + Math.random() * 0.4;
      shootingDirX = -Math.cos(angle);
      shootingDirY = -Math.sin(angle);
      shootingSpeed = 7.5 + Math.random() * 2.5;
    }

    const meteorAge = time - shootingStart;
    if (meteorAge >= 0 && meteorAge < 0.95) {
      const currentHeadX = shootingStartX + shootingDirX * shootingSpeed * meteorAge;
      const currentHeadY = shootingStartY + shootingDirY * shootingSpeed * meteorAge;
      const trailLength = 1.45 * Math.min(1.0, meteorAge * 3.5);
      const currentTailX = currentHeadX - shootingDirX * trailLength;
      const currentTailY = currentHeadY - shootingDirY * trailLength;
      const meteorAlpha = Math.sin(meteorAge / 0.95 * Math.PI) * 0.92;

      gl.useProgram(meteorProgram);
      gl.uniformMatrix4fv(meteorUniforms.mvp, false, mvp);
      gl.uniform2f(meteorUniforms.head, currentHeadX, currentHeadY);
      gl.uniform2f(meteorUniforms.tail, currentTailX, currentTailY);
      gl.uniform1f(meteorUniforms.alpha, meteorAlpha);
      gl.bindVertexArray(meteorQuad);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    requestAnimationFrame(render);
  }

  canvas.addEventListener("pointerdown", event => {
    dragging = true;
    previousX = event.clientX;
    previousY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
    document.body.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", event => {
    if (!dragging) return;
    targetYaw += (event.clientX - previousX) * 0.0065;
    targetPitch += (event.clientY - previousY) * 0.0055;
    targetPitch = Math.max(0.35, Math.min(1.45, targetPitch));
    previousX = event.clientX;
    previousY = event.clientY;
  });

  function stopDrag() {
    dragging = false;
    document.body.classList.remove("dragging");
  }

  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);

  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    zoom *= Math.exp(-event.deltaY * 0.0012);
    zoom = Math.max(0.90, Math.min(2.60, zoom));
  }, { passive: false });

  window.addEventListener("resize", resize);
  resize();
  gl.clearColor(0, 0, 0, 1);
  requestAnimationFrame(render);
})();