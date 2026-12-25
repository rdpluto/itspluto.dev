import { ExternalTexture, type WebGLRenderer } from 'three'

const SLICE_COUNT = 16
const MAX_ANISOTROPY = 8

export async function uploadInSlices(renderer: WebGLRenderer, picture: ImageBitmap) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const texture = gl.createTexture()
  const { width, height } = picture
  const { TEXTURE_2D } = gl
  const anisotropyExt = gl.getExtension('EXT_texture_filter_anisotropic')

  // both resets matter: three may leave uploads flipped, and remembers what it had bound
  function withBoundTexture(action: () => void) {
    renderer.resetState()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(TEXTURE_2D, texture)
    action()
    renderer.resetState()
  }

  withBoundTexture(() => {
    const mipLevels = Math.floor(Math.log2(Math.max(width, height))) + 1
    gl.texStorage2D(TEXTURE_2D, mipLevels, gl.SRGB8_ALPHA8, width, height)
    gl.texParameteri(TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
      gl.texParameteri(TEXTURE_2D, axis, gl.CLAMP_TO_EDGE)
    }
    if (anisotropyExt) {
      const maxAnisotropy = Math.min(MAX_ANISOTROPY, renderer.capabilities.getMaxAnisotropy())
      gl.texParameterf(TEXTURE_2D, anisotropyExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAnisotropy)
    }
  })

  // firefox ignores the crop of an image bitmap, so a canvas cuts the slices
  const sliceCanvas = document.createElement('canvas')
  const sliceContext = sliceCanvas.getContext('2d', { willReadFrequently: true })!
  sliceCanvas.width = width

  for (let i = 0; i < SLICE_COUNT; i++) {
    const sliceTop = Math.floor((i / SLICE_COUNT) * height)
    sliceCanvas.height = Math.floor(((i + 1) / SLICE_COUNT) * height) - sliceTop
    sliceContext.drawImage(picture, 0, -sliceTop)
    withBoundTexture(() => gl.texSubImage2D(TEXTURE_2D, 0, 0, sliceTop, gl.RGBA, gl.UNSIGNED_BYTE, sliceCanvas))
    await new Promise(requestAnimationFrame)
  }

  picture.close()
  const contextWasLost = !gl.isTexture(texture)
  if (contextWasLost) throw new Error('The graphics card was lost during the upload')
  withBoundTexture(() => gl.generateMipmap(TEXTURE_2D))
  return new ExternalTexture(texture)
}
