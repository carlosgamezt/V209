// Código QR (ISO/IEC 18004) mínimo y sin dependencias: modo byte, corrección M (≈15 %), versiones 1 a 20.
// Uso: el QR del verificador público de la SAT en el PDF de NEXA (carta y ticket). La URL se arma SOLO con datos
// del XML certificado (autorización, NIT del emisor, ID del receptor y gran total): ver urlVerificadorSat.
// Basado en el algoritmo de referencia de Project Nayuki (MIT), reducido a lo que NEXA necesita.

const ECC_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];   // codewords de corrección por bloque
const BLOQUES_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
const VERSION_MAX = 20;

const modulosDatos = (v: number) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
const codewordsDatos = (v: number) => Math.floor(modulosDatos(v) / 8) - ECC_M[v] * BLOQUES_M[v];

function mulGf(x: number, y: number): number { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z & 0xff; }
function divisorRs(grado: number): number[] {
  const r = new Array(grado).fill(0); r[grado - 1] = 1; let raiz = 1;
  for (let i = 0; i < grado; i++) { for (let j = 0; j < grado; j++) { r[j] = mulGf(r[j], raiz); if (j + 1 < grado) r[j] ^= r[j + 1]; } raiz = mulGf(raiz, 0x02); }
  return r;
}
function restoRs(datos: number[], div: number[]): number[] {
  const r = new Array(div.length).fill(0);
  for (const b of datos) { const f = b ^ (r.shift() as number); r.push(0); div.forEach((c, i) => (r[i] ^= mulGf(c, f))); }
  return r;
}

/** Matriz del QR: true = módulo oscuro. Lanza si el texto no cabe en la versión 20 (≈ 666 bytes en M). */
export function codigoQr(texto: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(texto));
  let v = 1; for (; v <= VERSION_MAX; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= codewordsDatos(v) * 8) break;
  if (v > VERSION_MAX) throw new Error("Texto demasiado largo para el QR");
  // Bits de datos: modo byte, longitud, bytes, terminador, relleno.
  const bits: number[] = []; const pon = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pon(4, 4); pon(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) pon(b, 8);
  const cap = codewordsDatos(v) * 8; pon(0, Math.min(4, cap - bits.length)); pon(0, (8 - (bits.length % 8)) % 8);
  for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) pon(p, 8);
  const datos: number[] = []; for (let i = 0; i < bits.length; i += 8) datos.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  // Bloques con corrección y entrelazado.
  const nb = BLOQUES_M[v], ecc = ECC_M[v], brutos = Math.floor(modulosDatos(v) / 8), cortos = nb - (brutos % nb), largoCorto = Math.floor(brutos / nb), div = divisorRs(ecc);
  const bloques: number[][] = []; for (let i = 0, k = 0; i < nb; i++) { const d = datos.slice(k, k + largoCorto - ecc + (i < cortos ? 0 : 1)); k += d.length; const e = restoRs(d, div); if (i < cortos) d.push(0); bloques.push(d.concat(e)); }
  const cw: number[] = []; for (let i = 0; i < bloques[0].length; i++) for (let j = 0; j < nb; j++) if (i !== largoCorto - ecc || j >= cortos) cw.push(bloques[j][i]);
  // Patrones de función.
  const n = v * 4 + 17, m: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false)), fn: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  const fija = (x: number, y: number, osc: boolean) => { m[y][x] = osc; fn[y][x] = true; };
  for (let i = 0; i < n; i++) { fija(6, i, i % 2 === 0); fija(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy)); if (x >= 0 && x < n && y >= 0 && y < n) fija(x, y, d !== 2 && d !== 4); }
  if (v > 1) {
    const na = Math.floor(v / 7) + 2, paso = Math.floor((v * 8 + na * 3 + 5) / (na * 4 - 4)) * 2, pos = [6]; for (let p = n - 7; pos.length < na; p -= paso) pos.splice(1, 0, p);
    for (let i = 0; i < na; i++) for (let j = 0; j < na; j++) { if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) continue; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fija(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
  }
  const formato = (mask: number) => { const d = (0 << 3) | mask; let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); const b = ((d << 10) | r) ^ 0x5412; const bit = (i: number) => ((b >>> i) & 1) === 1;   // M = 00
    for (let i = 0; i <= 5; i++) fija(8, i, bit(i)); fija(8, 7, bit(6)); fija(8, 8, bit(7)); fija(7, 8, bit(8)); for (let i = 9; i < 15; i++) fija(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) fija(n - 1 - i, 8, bit(i)); for (let i = 8; i < 15; i++) fija(8, n - 15 + i, bit(i)); fija(8, n - 8, true); };
  formato(0);
  if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const b = (v << 12) | r; for (let i = 0; i < 18; i++) { const o = ((b >>> i) & 1) === 1, a = n - 11 + (i % 3), c = Math.floor(i / 3); fija(a, c, o); fija(c, a, o); } }
  // Datos en zigzag.
  let k = 0; for (let der = n - 1; der >= 1; der -= 2) { if (der === 6) der = 5; for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) { const x = der - j, arriba = ((der + 1) & 2) === 0, y = arriba ? n - 1 - vert : vert; if (!fn[y][x] && k < cw.length * 8) { m[y][x] = ((cw[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; } } }
  // Máscara: la de menor penalización.
  const enmascara = (mask: number) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (fn[y][x]) continue; const p = [(x + y) % 2, y % 2, x % 3, (x + y) % 3, (Math.floor(x / 3) + Math.floor(y / 2)) % 2, ((x * y) % 2) + ((x * y) % 3), (((x * y) % 2) + ((x * y) % 3)) % 2, (((x + y) % 2) + ((x * y) % 3)) % 2][mask]; if (p === 0) m[y][x] = !m[y][x]; } };
  let mejor = 0, menor = Infinity;
  for (let mask = 0; mask < 8; mask++) { enmascara(mask); formato(mask); const p = penalizacion(m); if (p < menor) { menor = p; mejor = mask; } enmascara(mask); }
  enmascara(mejor); formato(mejor);
  return m;
}

function penalizacion(m: boolean[][]): number {
  const n = m.length; let p = 0, oscuros = 0;
  const linea = (get: (i: number) => boolean) => { let run = 1; for (let i = 1; i <= n; i++) { if (i < n && get(i) === get(i - 1)) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    for (let i = 0; i + 7 <= n; i++) { const pat = [true, false, true, true, true, false, true].every((b, j) => get(i + j) === b); if (!pat) continue; const claro = (a: number, b: number) => { for (let j = a; j < b; j++) if (j >= 0 && j < n && get(j)) return false; return true; }; if (claro(i - 4, i) || claro(i + 7, i + 11)) p += 40; } };
  for (let y = 0; y < n; y++) linea((i) => m[y][i]);
  for (let x = 0; x < n; x++) linea((i) => m[i][x]);
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
  for (const f of m) for (const c of f) if (c) oscuros++;
  return p + Math.floor(Math.abs(oscuros * 20 - n * n * 10) / (n * n)) * 10;
}

/** Enlace al verificador público de DTE de la SAT con los cuatro datos que pide (todos del XML certificado). */
export function urlVerificadorSat(p: { autorizacion: string; nitEmisor: string; idReceptor: string; granTotal: string }): string {
  const e = encodeURIComponent;
  return `https://felpub.c.sat.gob.gt/verificador-web/publico/vistas/verificacionDte.jsf?tipo=autorizacion&numero=${e(p.autorizacion)}&emisor=${e(p.nitEmisor)}&receptor=${e(p.idReceptor)}&monto=${e(p.granTotal)}`;
}
