// 画布视图协作：图层定位 / 缩放 / 复位（跨面板用自定义事件，避免把 Canvas ref 层层传递）
export const LOCATE_LAYER_EVENT = "st-locate-layer";
export const ZOOM_VIEW_EVENT = "st-zoom-view";
export const RESET_VIEW_EVENT = "st-reset-view";

export function locateLayer(id: string) {
  window.dispatchEvent(new CustomEvent(LOCATE_LAYER_EVENT, { detail: id }));
}

export function zoomView(factor: number) {
  window.dispatchEvent(new CustomEvent(ZOOM_VIEW_EVENT, { detail: factor }));
}

export function resetView() {
  window.dispatchEvent(new Event(RESET_VIEW_EVENT));
}
