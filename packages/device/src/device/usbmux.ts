import { isPlainObject } from '#core/core/json-file.js';

/**
 * macOS에 든 usbmuxd와 주고받는 형식. USB로 꽂은 iOS 기기의 포트에 잇는 데만 쓴다.
 * 메시지는 16바이트 헤더(전체 길이, 버전, 종류, 번호. 모두 리틀 엔디언 32비트)와 XML plist다.
 * 소켓을 여는 일은 local-transport.ts에만 있다.
 */
const HEADER_BYTES = 16;
const VERSION = 1;
const PLIST_MESSAGE = 8;
const TAG = 1;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const LIBRARY_VERSION = 3;
const REFUSED = 3;

type Plist = string | number | boolean | Plist[] | { [key: string]: Plist };
type Message = Record<string, string | number>;

const CLIENT: Message = {
  ClientVersionString: 'gestalt',
  ProgName: 'gestalt',
  kLibUSBMuxVersion: LIBRARY_VERSION,
};

export const LIST_DEVICES: Message = { MessageType: 'ListDevices', ...CLIENT };

/** usbmuxd는 포트를 네트워크 바이트 순서로 적은 값을 받는다 */
export function connectMessage(deviceId: number, port: number): Message {
  const swapped = Buffer.alloc(2);
  swapped.writeUInt16BE(port);
  return {
    MessageType: 'Connect',
    ...CLIENT,
    DeviceID: deviceId,
    PortNumber: swapped.readUInt16LE(),
  };
}

export function encodeUsbmux(message: Message): Buffer {
  const entries = Object.entries(message).map(([key, value]) =>
    typeof value === 'number'
      ? `<key>${key}</key><integer>${value}</integer>`
      : `<key>${key}</key><string>${value}</string>`,
  );
  const body = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${entries.join('')}</dict></plist>`,
  );
  const header = Buffer.alloc(HEADER_BYTES);
  [HEADER_BYTES + body.length, VERSION, PLIST_MESSAGE, TAG].forEach((value, index) =>
    header.writeUInt32LE(value, index * 4),
  );
  return Buffer.concat([header, body]);
}

/** 아직 다 안 왔으면 null */
export function decodeUsbmux(received: Buffer): { payload: Plist } | null {
  if (received.length < HEADER_BYTES) return null;
  const length = received.readUInt32LE(0);
  if (length < HEADER_BYTES || length > MAX_MESSAGE_BYTES) {
    throw new Error('usbmuxd가 보낸 메시지를 읽을 수 없어요');
  }
  if (received.length < length) return null;
  return { payload: parsePlist(received.subarray(HEADER_BYTES, length).toString('utf8')) };
}

const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&amp;': '&',
};

function unescape(text: string): string {
  return text.replace(/&(?:lt|gt|quot|apos|amp);/g, (entity) => ENTITIES[entity]!);
}

/** usbmuxd가 보내는 모양만 읽는다. 일반 plist 파서가 아니다 */
function parsePlist(xml: string): Plist {
  const tokens = [
    ...xml.matchAll(
      /<(key|string|integer|real|date|data)>([^<]*)<\/\1>|<(true|false|string|data|dict|array)\s*\/>|<(\/?)(dict|array)>/g,
    ),
  ];
  let index = 0;

  const next = (): RegExpMatchArray => {
    const token = tokens[index++];
    if (!token) throw new Error('usbmuxd가 보낸 plist가 중간에 끊겼어요');
    return token;
  };
  const closes = (container: string): boolean => {
    const token = tokens[index];
    if (token?.[4] !== '/' || token[5] !== container) return false;
    index++;
    return true;
  };
  const value = (token: RegExpMatchArray): Plist => {
    const [, tag, text = '', empty, , container] = token;
    if (tag === 'integer' || tag === 'real') return Number(text);
    if (tag !== undefined) return unescape(text);
    if (empty === 'true' || empty === 'false') return empty === 'true';
    if (empty === 'dict') return {};
    if (empty === 'array') return [];
    if (empty !== undefined) return '';
    if (container === 'array') {
      const items: Plist[] = [];
      while (!closes('array')) items.push(value(next()));
      return items;
    }
    const entries: [string, Plist][] = [];
    while (!closes('dict')) {
      const key = next();
      if (key[1] !== 'key') throw new Error('usbmuxd가 보낸 plist에 키가 없어요');
      entries.push([unescape(key[2]!), value(next())]);
    }
    return Object.fromEntries(entries);
  };
  return value(next());
}

/** 도구에 따라 UDID 가운데의 하이픈을 빼고 적는다 */
function plainUdid(udid: unknown): string {
  return String(udid).replaceAll('-', '').toLowerCase();
}

/** usbmuxd가 이 기기에 붙인 번호. Wi-Fi로만 보이는 기기는 쓰지 않는다 */
export function usbDeviceId(reply: unknown, udid: string): number {
  const listed = isPlainObject(reply) ? reply['DeviceList'] : undefined;
  if (!Array.isArray(listed)) throw new Error('usbmuxd가 기기 목록을 안 돌려줬어요');
  const attached = listed
    .filter(isPlainObject)
    .map(({ DeviceID, Properties }) => ({
      id: DeviceID,
      properties: isPlainObject(Properties) ? Properties : {},
    }))
    .filter(({ properties }) => plainUdid(properties['SerialNumber']) === plainUdid(udid));
  const usb = attached.find(({ properties }) => properties['ConnectionType'] === 'USB');
  if (typeof usb?.id === 'number') return usb.id;
  throw new Error(
    attached.length > 0
      ? '기기가 Wi-Fi로만 연결돼 있어요. USB 케이블로 꽂아 주세요'
      : 'USB로 꽂힌 기기를 못 찾았어요. 케이블을 확인해 주세요',
  );
}

export function usbmuxResult(reply: unknown): void {
  const code = isPlainObject(reply) ? reply['Number'] : undefined;
  if (code === 0) return;
  throw new Error(
    code === REFUSED
      ? '기기의 러너가 아직 요청을 받지 않아요'
      : `usbmuxd가 기기에 잇지 못했어요 (${String(code)})`,
  );
}
