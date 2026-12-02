/**
 * Cấu hình bật/tắt các nút nổi trên website (bảng Setting, key `widget.*`) có cache ngắn.
 * Chưa có dòng cấu hình thì mặc định BẬT cả ba.
 */
const prisma = require('../../config/db');

const TTL_MS = 30 * 1000;
let cache = null;
let cachedAt = 0;

const KEYS = {
    'widget.show_call': 'showCall',
    'widget.show_zalo': 'showZalo',
    'widget.show_chat': 'showChat'
};

const ALL_ON = { showCall: true, showZalo: true, showChat: true };

async function get(force = false) {
    if (!force && cache && Date.now() - cachedAt < TTL_MS) return cache;
    let rows = [];
    try {
        rows = await prisma.setting.findMany({ where: { key: { startsWith: 'widget.' } } });
    } catch (e) {
        return cache || ALL_ON; // DB lỗi: giữ bản cũ, không có thì hiện hết
    }
    const next = { ...ALL_ON };
    rows.forEach((r) => {
        if (KEYS[r.key]) next[KEYS[r.key]] = String(r.value).toLowerCase() !== 'false';
    });
    cache = next;
    cachedAt = Date.now();
    return cache;
}

function invalidate() {
    cache = null;
    cachedAt = 0;
}

module.exports = { get, invalidate, KEYS };
