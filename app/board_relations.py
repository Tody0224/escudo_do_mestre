import base64
import binascii
import math
import re

from .scene_relations import normalize_id

MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_VIDEO_BYTES = 256 * 1024 * 1024
MAX_STREAMED_VIDEO_BYTES = 4 * 1024 * 1024 * 1024
VIDEO_CHUNK_BYTES = 1024 * 1024
_IMAGE_DATA_URL = re.compile(
    r"^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]*={0,2})$"
)
_IMAGE_SIGNATURES = {
    "png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
    "jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
    "webp": lambda data: len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP",
}

def valid_video_signature(mime, data):
    if mime == "video/mp4":
        return len(data) >= 12 and data[4:8] == b"ftyp"
    if mime == "video/webm":
        return data.startswith(b"\x1a\x45\xdf\xa3")
    return False


def valid_sound_signature(mime, data):
    if mime == "audio/mpeg":
        return data.startswith(b"ID3") or (
            len(data) >= 2 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0
        )
    if mime == "audio/wav":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    if mime == "audio/ogg":
        return data.startswith(b"OggS")
    if mime == "audio/mp4":
        return len(data) >= 12 and data[4:8] == b"ftyp"
    return False


def normalize_coordinate(value, label):
    if isinstance(value, bool):
        raise ValueError(f"{label} inválida.")
    try:
        coordinate = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} inválida.") from None
    if not math.isfinite(coordinate) or not 0 <= coordinate <= 100:
        raise ValueError(f"{label} deve estar entre 0 e 100.")
    return coordinate


def normalize_board_offset(value, label):
    if isinstance(value, bool) or (
        isinstance(value, float) and not value.is_integer()
    ):
        raise ValueError(f"{label} inválida.")
    try:
        offset = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} inválida.") from None
    if not 0 <= offset <= 10000:
        raise ValueError(f"{label} deve estar entre 0 e 10000.")
    return offset


def normalize_image_data(value, label="Imagem"):
    if value in (None, ""):
        return ""
    if not isinstance(value, str):
        raise ValueError(f"{label} inválida.")
    if len(value) > (MAX_IMAGE_BYTES * 4 // 3) + 256:
        raise ValueError(f"{label} excede o limite de 4 MB.")

    match = _IMAGE_DATA_URL.fullmatch(value)
    if not match:
        raise ValueError(f"{label} deve ser PNG, JPEG ou WebP em Base64.")

    image_type, encoded = match.groups()
    try:
        image_bytes = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError(f"{label} está codificada incorretamente.") from None
    if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
        raise ValueError(f"{label} deve ter no máximo 4 MB.")
    if not _IMAGE_SIGNATURES[image_type](image_bytes):
        raise ValueError(f"O conteúdo não corresponde ao formato de {label.lower()}.")
    return value


def normalize_scene_media(kind, value):
    if kind == "image":
        image = normalize_image_data(value, "Imagem de impacto")
        if not image:
            raise ValueError("A imagem de impacto é obrigatória.")
        return image
    if kind != "video" or not isinstance(value, str):
        raise ValueError("O tipo de mídia é inválido.")
    if len(value) > (MAX_VIDEO_BYTES * 4 // 3) + 256:
        raise ValueError("O vídeo excede o limite de 256 MB.")
    match = re.fullmatch(r"data:video/(mp4|webm);base64,([A-Za-z0-9+/]*={0,2})", value)
    if not match:
        raise ValueError("O vídeo deve ser MP4 ou WebM em Base64.")
    try:
        data = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("O vídeo está codificado incorretamente.") from None
    valid = valid_video_signature(f"video/{match.group(1)}", data)
    if len(data) > MAX_VIDEO_BYTES:
        raise ValueError("O vídeo excede o limite de 256 MB.")
    if not valid:
        raise ValueError("O conteúdo do vídeo não corresponde ao formato informado.")
    return value


def normalize_grid_size(value):
    if isinstance(value, bool) or (
        isinstance(value, float) and not value.is_integer()
    ):
        raise ValueError("O tamanho da grade deve ser um número entre 8 e 256.")
    try:
        grid_size = int(value)
    except (TypeError, ValueError):
        raise ValueError("O tamanho da grade deve ser um número entre 8 e 256.") from None
    if not 8 <= grid_size <= 256:
        raise ValueError("O tamanho da grade deve ser um número entre 8 e 256.")
    return grid_size


def normalize_boolean(value, label):
    if value in (True, 1, "1"):
        return 1
    if value in (False, 0, "0"):
        return 0
    raise ValueError(f"{label} inválido.")


def validate_board_token(conn, scene_id, entity_type, entity_id):
    scene_id = normalize_id(scene_id, "Cena")
    entity_id = normalize_id(entity_id, "Ficha")
    if entity_type not in ("agent", "npc"):
        raise ValueError("O tipo de ficha do token é inválido.")

    if entity_type == "agent":
        row = conn.execute(
            """SELECT 1 FROM agents
               JOIN scenes ON scenes.campaign_id = agents.campaign_id
               WHERE agents.id = ? AND scenes.id = ?""",
            (entity_id, scene_id),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT 1 FROM npcs WHERE id = ? AND scene_id = ?",
            (entity_id, scene_id),
        ).fetchone()
    if row is None:
        raise ValueError("A ficha selecionada não pertence à cena ou campanha.")
    return scene_id, entity_id


def validate_board_marker(conn, scene_id, target_type, target_id):
    scene_id = normalize_id(scene_id, "Cena")
    target_id = normalize_id(target_id, "Conteúdo")
    if target_type == "scene":
        row = conn.execute(
            """SELECT 1 FROM scenes AS source
               JOIN scenes AS target ON target.campaign_id = source.campaign_id
               WHERE source.id = ? AND target.id = ? AND source.id != target.id""",
            (scene_id, target_id),
        ).fetchone()
    elif target_type == "poi":
        row = conn.execute(
            "SELECT 1 FROM pois WHERE id = ? AND scene_id = ?",
            (target_id, scene_id),
        ).fetchone()
    elif target_type == "item":
        row = conn.execute(
            "SELECT 1 FROM items WHERE id = ? AND scene_id = ?",
            (target_id, scene_id),
        ).fetchone()
    else:
        raise ValueError("O tipo de conteúdo do marcador é inválido.")
    if row is None:
        raise ValueError("O conteúdo selecionado não pertence à mesma cena ou campanha.")
    return scene_id, target_id
