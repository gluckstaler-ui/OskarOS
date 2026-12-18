import type { LayerState, SourceImage } from './types'

/** The layers of a library picture (its groups left out), bottom to top; none for a flat one. */
export function pictureLayers(img: Pick<SourceImage, 'nb3'>): LayerState[] {
  return img.nb3?.layerState?.length ? img.nb3.layerState.filter((l) => l.kind !== 'group') : (img.nb3?.layers || []).map((file, i) => ({ file, name: i ? `Layer ${i + 1}` : 'Background' }))
}

/** A layered picture is a Photoshop file: the library shows it under that name (Ralph, 18 Dec 2026). Its .png beside it
 *  is how it looks, for pages. */
export function libraryName(img: Pick<SourceImage, 'nb3' | 'filename'>): string {
  return pictureLayers(img).length ? img.nb3?.psdFile?.split('/').pop() || img.filename.replace(/\.[^.]+$/, '.psd') : img.filename
}

/** Photoshop's own blue, for the PSD mark. */
export const PSD_BLUE = '#31A8FF', PSD_INK = '#001E36'
