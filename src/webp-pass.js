// Single camera-facing image. Color and coverage always come from the
// original frame. The small second texture supplies only view-space depth.
const vertex = `#version 300 es
uniform vec2 center;
uniform vec2 extent;
uniform vec2 roll;
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  uv = vec2(p.x, -p.y) * 0.5 + 0.5;
  mat2 turn = mat2(roll.x,roll.y,-roll.y,roll.x);
  gl_Position = vec4(center + extent * (turn*p), 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D imageMap;
uniform highp sampler2D depthMap;
uniform vec2 clipRange;
uniform vec2 placement;
uniform float opacity;
out vec4 result;
void main() {
  vec4 photo = texture(imageMap, uv);
  if (photo.a < 0.003) discard;
  float offset = (texture(depthMap,uv).r * 255.0 - 128.0) / 128.0;
  float d = placement.x - offset * placement.y;
  float n = clipRange.x, f = clipRange.y;
  if (d <= n || d >= f) discard;
  gl_FragDepth = (f/(f-n)) * (1.0-n/d);
  result = photo * opacity;
}`;

function compile(gl) {
  const program = gl.createProgram();
  try {
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(kind);
      try {
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      } finally {
        gl.deleteShader(shader);
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program));
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

export class PreviewPass {
  constructor(renderer) {
    const gl = (this.gl = renderer.gl);
    this.parent = renderer.program;
    this.program = compile(gl);
    this.u = Object.fromEntries(
      [
        "center",
        "extent",
        "roll",
        "clipRange",
        "placement",
        "opacity",
        "imageMap",
        "depthMap",
      ].map((name) => [name, gl.getUniformLocation(this.program, name)]),
    );
    this.photo = gl.createTexture();
    this.depth = gl.createTexture();
  }
  bind(slot, texture, filter) {
    const gl = this.gl;
    gl.activeTexture(slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (!this.frame) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
  }
  draw(frame, pose, camera, opacity) {
    const { gl, u } = this;
    gl.bindVertexArray(null);
    gl.useProgram(this.program);
    const update = this.frame !== frame;
    try {
      this.bind(gl.TEXTURE0, this.photo, gl.LINEAR_MIPMAP_LINEAR);
      if (update) {
        // Premultiply before filtering so transparent borders have no dark fringe.
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        try {
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            frame.image,
          );
        } finally {
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      this.bind(gl.TEXTURE1, this.depth, gl.LINEAR);
      if (update) {
        const side = Math.sqrt(frame.depth.length);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.R8,
          side,
          side,
          0,
          gl.RED,
          gl.UNSIGNED_BYTE,
          frame.depth,
        );
        this.frame = frame;
      }
      gl.uniform1i(u.imageMap, 0);
      gl.uniform1i(u.depthMap, 1);
      gl.uniform2fv(u.center, pose.center);
      gl.uniform2fv(u.extent, pose.extent);
      gl.uniform2fv(u.roll, pose.roll);
      gl.uniform2f(u.clipRange, camera.near, camera.far);
      gl.uniform2f(u.placement, pose.distance, pose.radius);
      gl.uniform1f(u.opacity, opacity);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } finally {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.blendFuncSeparate(
        gl.SRC_ALPHA,
        gl.ONE_MINUS_SRC_ALPHA,
        gl.ONE,
        gl.ONE_MINUS_SRC_ALPHA,
      );
      if (opacity >= 1) gl.disable(gl.BLEND);
      gl.useProgram(this.parent);
    }
  }
  dispose() {
    this.gl.deleteTexture(this.photo);
    this.gl.deleteTexture(this.depth);
    this.gl.deleteProgram(this.program);
  }
}
