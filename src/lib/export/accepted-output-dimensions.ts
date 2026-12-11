/**
 * Server-side acceptance for export dimensions.
 *
 * The plan caps each variant at the recording's real pixels (`capOutputToSource`)
 * so a 720p take is never upscaled to 1080p. The client therefore often asks
 * for dimensions SMALLER than the preset. That is legitimate, but the server
 * must still own the shape: it accepts only even, positive dimensions that fit
 * inside the plan's preset envelope and keep the preset's aspect ratio (within
 * two pixels, enough for even-rounding). Anything else is rejected.
 *
 * The accepted dimensions are what the artifact is verified against, so a
 * client can never claim a different size than it uploaded.
 */

export interface OutputDimensions {
  width: number;
  height: number;
}

/** Max legal delta (px) between requested width and the preset-implied width. */
const ASPECT_TOLERANCE_PX = 2;

export function acceptOutputDimensions(
  preset: OutputDimensions,
  ceiling: OutputDimensions,
  requested: { width: unknown; height: unknown },
): OutputDimensions | null {
  const width = requested.width;
  const height = requested.height;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width <= 0 || height <= 0) return null;

  // H.264 requires even coded dimensions.
  if (width % 2 !== 0 || height % 2 !== 0) return null;

  // Never exceed the plan envelope (preset clamped to the user's max
  // resolution) in either axis.
  if (width > ceiling.width || height > ceiling.height) return null;

  // Same shape as the preset, not merely the same orientation.
  if (preset.width <= 0 || preset.height <= 0) return null;
  const impliedWidth = Math.round((preset.width * height) / preset.height);
  if (Math.abs(width - impliedWidth) > ASPECT_TOLERANCE_PX) return null;

  return { width, height };
}
