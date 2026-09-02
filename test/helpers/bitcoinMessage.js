import { ethers } from "ethers";
import crypto from "node:crypto";

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BITCOIN_MAGIC = Buffer.from("\x18Bitcoin Signed Message:\n", "latin1");

function encodeVarIntBuf(n) {
  if (n < 0xfd) return Buffer.from([n]);
  if (n <= 0xffff) return Buffer.from([0xfd, n & 0xff, (n >> 8) & 0xff]);
  if (n <= 0xffffffff) {
    const b = Buffer.alloc(5);
    b[0] = 0xfe;
    b.writeUInt32LE(n, 1);
    return b;
  }
  const b = Buffer.alloc(9);
  b[0] = 0xff;
  b.writeBigUInt64LE(BigInt(n), 1);
  return b;
}

/** dSHA256(prefix || varint(len) || message) -> Buffer(32), igual ao contrato. */
function btcMessageDigest(message) {
  const msg = Buffer.from(message, "utf8");
  const full = Buffer.concat([BITCOIN_MAGIC, encodeVarIntBuf(msg.length), msg]);
  const h1 = crypto.createHash("sha256").update(full).digest();
  return crypto.createHash("sha256").update(h1).digest();
}

function hash160(buf) {
  const sha = crypto.createHash("sha256").update(buf).digest();
  return crypto.createHash("ripemd160").update(sha).digest();
}

// ---- bech32 (BIP173) encode para P2WPKH ----
function bech32Polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}
function hrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}
function bech32Checksum(hrp, data) {
  const values = hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0]);
  const mod = bech32Polymod(values) ^ 1;
  const out = [];
  for (let i = 0; i < 6; i++) out.push((mod >> (5 * (5 - i))) & 31);
  return out;
}
function convertBits(data, fromBits, toBits, pad) {
  let acc = 0;
  let bits = 0;
  const ret = [];
  const maxv = (1 << toBits) - 1;
  for (const value of data) {
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >> bits) & maxv);
    }
  }
  if (pad && bits > 0) ret.push((acc << (toBits - bits)) & maxv);
  return ret;
}
function encodeP2WPKH(hash160Buf) {
  const program = convertBits(Array.from(hash160Buf), 8, 5, true);
  const data = [0].concat(program); // witness version 0
  const combined = data.concat(bech32Checksum("bc", data));
  let addr = "bc1";
  for (const d of combined) addr += BECH32_CHARSET.charAt(d);
  return addr;
}

/** Base58Check: encodeBase58(version || payload || dSHA256(version||payload)[0:4]). */
function base58CheckEncode(version, payload) {
  const body = ethers.concat([new Uint8Array([version]), payload]);
  const checksum = ethers.getBytes(ethers.sha256(ethers.sha256(body))).slice(0, 4);
  return ethers.encodeBase58(ethers.concat([body, checksum]));
}

/**
 * Deriva uma identidade Bitcoin (chave aleatoria) com o endereco do tipo pedido e o pubkey.
 * @param {"p2wpkh"|"p2pkh"|"p2pkh-uncompressed"|"p2sh"} type
 */
let identitySequence = 1n;

function deriveBtcIdentity(type = "p2wpkh") {
  const sk = new ethers.SigningKey(ethers.toBeHex(identitySequence++, 32));
  const pub = ethers.getBytes(sk.publicKey); // 0x04 || X(32) || Y(32)
  const pubKeyX = ethers.hexlify(pub.slice(1, 33));
  const pubKeyY = ethers.hexlify(pub.slice(33, 65));
  const compressed = Buffer.from(ethers.getBytes(sk.compressedPublicKey));
  const keyHash = hash160(compressed); // Buffer(20)

  let btcAddress;
  if (type === "p2pkh") {
    btcAddress = base58CheckEncode(0x00, keyHash);
  } else if (type === "p2pkh-uncompressed") {
    btcAddress = base58CheckEncode(0x00, hash160(Buffer.from(pub)));
  } else if (type === "p2sh") {
    const redeem = Buffer.concat([Buffer.from([0x00, 0x14]), keyHash]); // OP_0 PUSH20 keyHash
    btcAddress = base58CheckEncode(0x05, hash160(redeem));
  } else {
    btcAddress = encodeP2WPKH(keyHash);
  }
  return { sk, pubKeyX, pubKeyY, btcAddress, type };
}

/**
 * Assina a mensagem no padrao Bitcoin real (dSHA256 + ECDSA bruto) -> 65 bytes (header||r||s).
 */
function signBitcoinMessage(sk, message) {
  const digest = btcMessageDigest(message);
  const sig = sk.sign(digest);
  // header arbitrario (0x00); o contrato le apenas r,s e testa v=27/28.
  return ethers.concat([new Uint8Array([0x00]), sig.r, sig.s]);
}

export {
  encodeVarIntBuf,
  btcMessageDigest,
  hash160,
  encodeP2WPKH,
  base58CheckEncode,
  deriveBtcIdentity,
  signBitcoinMessage,
};
