export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
export const MAX_STREAMED_VIDEO_BYTES = 256 * 1024 * 1024;
export const VIDEO_CHUNK_BYTES = 1024 * 1024;

const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]*={0,2})$/;
const VIDEO_DATA_URL_RE = /^data:video\/(mp4|webm);base64,([A-Za-z0-9+/]*={0,2})$/;

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

export function validImageSignature(imageType: string, buf: Buffer): boolean {
  if (imageType === 'png') {
    return (
      buf.length >= 8 &&
      buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }
  if (imageType === 'jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (imageType === 'webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function validVideoSignature(mime: string, buf: Buffer): boolean {
  if (mime === 'video/mp4') {
    return buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (mime === 'video/webm') {
    return (
      buf.length >= 4 &&
      buf[0] === 0x1a &&
      buf[1] === 0x45 &&
      buf[2] === 0xdf &&
      buf[3] === 0xa3
    );
  }
  return false;
}

export function validSoundSignature(mime: string, buf: Buffer): boolean {
  if (mime === 'audio/mpeg') {
    return (
      (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') ||
      (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    );
  }
  if (mime === 'audio/wav') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }
  if (mime === 'audio/ogg') {
    return buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (mime === 'audio/mp4') {
    return buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  return false;
}

export function normalizeOptionalId(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'boolean') {
    throw new HttpError(400, `${label} inválido.`);
  }
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num <= 0) {
    throw new HttpError(400, `${label} inválido.`);
  }
  return num;
}

export function normalizeId(value: unknown, label: string): number {
  const id = normalizeOptionalId(value, label);
  if (id === null) {
    throw new HttpError(400, `${label} obrigatório.`);
  }
  return id;
}

export function normalizeInt(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

export function normalizeCoordinate(value: unknown, label: string): number {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    throw new HttpError(400, `${label} inválida.`);
  }
  const coordinate = Number(value);
  if (!Number.isFinite(coordinate) || coordinate < 0 || coordinate > 100) {
    throw new HttpError(400, `${label} deve estar entre 0 e 100.`);
  }
  return coordinate;
}

export function normalizeBoardOffset(value: unknown, label: string): number {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    throw new HttpError(400, `${label} inválida.`);
  }
  const num = Number(value);
  if (!Number.isInteger(num)) {
    throw new HttpError(400, `${label} inválida.`);
  }
  if (num < 0 || num > 10000) {
    throw new HttpError(400, `${label} deve estar entre 0 e 10000.`);
  }
  return num;
}

function decodeStrictBase64(encoded: string, errorMessage: string): Buffer {
  if (encoded.length % 4 !== 0) {
    throw new HttpError(400, errorMessage);
  }
  const buf = Buffer.from(encoded, 'base64');
  if (buf.toString('base64') !== encoded) {
    throw new HttpError(400, errorMessage);
  }
  return buf;
}

export function normalizeImageData(value: unknown, label = 'Imagem'): string {
  if (value === null || value === undefined || value === '') {
    return '';
  }
  if (typeof value !== 'string') {
    throw new HttpError(400, `${label} inválida.`);
  }
  if (value.length > Math.floor((MAX_IMAGE_BYTES * 4) / 3) + 256) {
    throw new HttpError(400, `${label} excede o limite de 4 MB.`);
  }
  const match = IMAGE_DATA_URL_RE.exec(value);
  if (!match) {
    throw new HttpError(400, `${label} deve ser PNG, JPEG ou WebP em Base64.`);
  }
  const [, imageType, encoded] = match;
  const imageBytes = decodeStrictBase64(encoded, `${label} está codificada incorretamente.`);
  if (!imageBytes.length || imageBytes.length > MAX_IMAGE_BYTES) {
    throw new HttpError(400, `${label} deve ter no máximo 4 MB.`);
  }
  if (!validImageSignature(imageType, imageBytes)) {
    throw new HttpError(400, `O conteúdo não corresponde ao formato de ${label.toLowerCase()}.`);
  }
  return value;
}

export function normalizeSceneMedia(kind: unknown, value: unknown): string {
  if (kind === 'image') {
    const image = normalizeImageData(value, 'Imagem de impacto');
    if (!image) {
      throw new HttpError(400, 'A imagem de impacto é obrigatória.');
    }
    return image;
  }
  if (kind !== 'video' || typeof value !== 'string') {
    throw new HttpError(400, 'O tipo de mídia é inválido.');
  }
  if (value.length > Math.floor((MAX_VIDEO_BYTES * 4) / 3) + 256) {
    throw new HttpError(400, 'O vídeo excede o limite de 256 MB.');
  }
  const match = VIDEO_DATA_URL_RE.exec(value);
  if (!match) {
    throw new HttpError(400, 'O vídeo deve ser MP4 ou WebM em Base64.');
  }
  const [, subtype, encoded] = match;
  const data = decodeStrictBase64(encoded, 'O vídeo está codificado incorretamente.');
  if (data.length > MAX_VIDEO_BYTES) {
    throw new HttpError(400, 'O vídeo excede o limite de 256 MB.');
  }
  if (!validVideoSignature(`video/${subtype}`, data)) {
    throw new HttpError(400, 'O conteúdo do vídeo não corresponde ao formato informado.');
  }
  return value;
}

export function normalizeGridSize(value: unknown): number {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    throw new HttpError(400, 'O tamanho da grade deve ser um número entre 8 e 256.');
  }
  const gridSize = Number(value);
  if (!Number.isInteger(gridSize) || gridSize < 8 || gridSize > 256) {
    throw new HttpError(400, 'O tamanho da grade deve ser um número entre 8 e 256.');
  }
  return gridSize;
}

export function normalizeBoolean(value: unknown, label: string): number {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw new HttpError(400, `${label} inválido.`);
}
