import type {
  CameraState,
  StlViewer,
  ScenePreview,
  WebPSceneObject,
  WebPPreview,
} from "./viewstl.cjs";
export type {
  ScenePreview,
  PreparePreview,
  WebPSceneObject,
  WebPPreview,
} from "./viewstl.cjs";
export function prepareWebPPreview(
  file: File,
  scene?: ScenePreview,
  signal?: AbortSignal,
): Promise<WebPSceneObject>;
export function nearestWebPView(
  preview: WebPPreview,
  camera: CameraState | Parameters<StlViewer["set_camera_view"]>[0],
): { row: number; column: number };
export function readWebPPreview(
  file: Blob,
  options?: { signal?: AbortSignal },
): Promise<WebPPreview>;
export function exportWebPPreview(
  viewer: StlViewer,
  id: number,
  options?: {
    signal?: AbortSignal;
    filename?: string;
    simplifiedDepth?: boolean;
    on_progress?: (progress: {
      loaded: number;
      total: number;
      phase: "rendering";
    }) => void;
  },
): Promise<{ blob: Blob; filename: string }>;
export function prepareWebPObject(
  document: Document,
  preview: WebPPreview,
  options?: { signal?: AbortSignal; scene?: ScenePreview },
): Promise<WebPSceneObject>;
