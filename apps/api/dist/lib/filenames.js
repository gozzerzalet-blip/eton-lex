/**
 * Codificación de nombres de archivo.
 *
 * Los navegadores envían el nombre real en UTF-8, pero busboy/multer lo leen
 * como latin-1. El resultado visible es «SESIÃ“N» en lugar de «SESIÓN».
 *
 * La causa se corrige una sola vez, al recibir el archivo, y también se
 * reparan los nombres ya guardados en la base de datos. No se renombran los
 * archivos físicos: el almacenamiento usa nombres aleatorios, así que el nombre
 * visible puede corregirse sin romper ninguna ruta.
 */
// Caracteres de Windows-1252 que no coinciden con latin-1 (0x80–0x9F).
const CP1252_TO_BYTE = new Map([
    [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84],
    [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88],
    [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c],
    [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93],
    [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
    [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
    [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);
/** Convierte un texto latin-1/Windows-1252 a bytes, o null si no es posible. */
function toBytes(value) {
    const bytes = Buffer.allocUnsafe(value.length);
    for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code <= 0xff) {
            bytes[i] = code;
        }
        else {
            const mapped = CP1252_TO_BYTE.get(code);
            if (mapped === undefined)
                return null;
            bytes[i] = mapped;
        }
    }
    return bytes;
}
/** Señales inequívocas de UTF-8 leído con latin-1/Windows-1252. */
function looksMojibake(value) {
    return /Ã[\u0080-\u00bf\u2018-\u203a]|Â[\u0080-\u00bf\u2018-\u203a]|â€|[\u0080-\u009f]/.test(value);
}
/**
 * Devuelve el nombre legible. Si el texto no está dañado, se conserva tal cual.
 * Se admiten hasta dos pasadas para reparar una doble codificación.
 */
export function repairMojibake(value) {
    let current = value;
    for (let pass = 0; pass < 2; pass += 1) {
        if (!looksMojibake(current))
            break;
        const bytes = toBytes(current);
        if (!bytes)
            break;
        const decoded = bytes.toString('utf8');
        if (decoded === current ||
            decoded.includes('\uFFFD') ||
            looksMojibake(decoded) === looksMojibake(current)) {
            break;
        }
        current = decoded;
    }
    return current;
}
/** Limpia separadores de ruta y aplica la reparación de codificación. */
export function safeFileName(value) {
    return repairMojibake(value)
        .replace(/[\\/]+/g, '-')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
}
//# sourceMappingURL=filenames.js.map