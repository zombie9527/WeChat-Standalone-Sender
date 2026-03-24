import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 微信消息发送脚本 (独立增强版)
 * 
 * 支持功能:
 * 1. 发送文本消息
 * 2. 发送图片消息 (含自动加密上传)
 * 3. 发送文件消息 (含自动加密上传)
 */

// ==================== 协议常量 ====================
const MessageType = { BOT: 2 };
const MessageItemType = { TEXT: 1, IMAGE: 2, FILE: 4 };
const MessageState = { FINISH: 2 };
const UploadMediaType = { IMAGE: 1, VIDEO: 2, FILE: 3 };

// ==================== 配置区域 ====================
const CONFIG = {
  baseUrl: process.env.BASE_URL || 'https://ilinkai.weixin.qq.com',
  cdnBaseUrl: process.env.CDN_BASE_URL || 'https://novac2c.cdn.weixin.qq.com/c2c',
  token: process.env.BOT_TOKEN,
  target: process.env.TARGET_ID,
};

// ==================== 加密与工具函数 ====================

/** 计算 AES-128-ECB 加密后的大小 (PKCS7 padding) */
function aesEcbPaddedSize(plaintextSize) {
  return Math.ceil((plaintextSize + 1) / 16) * 16;
}

/** AES-128-ECB 加密 */
function encryptAesEcb(plaintext, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

/** 生成唯一的 Client ID */
function generateClientId(prefix = 'standalone-weixin') {
  return `${prefix}:${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

/** 生成 X-WECHAT-UIN 请求头 */
function randomWechatUin() {
  const uint32 = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), 'utf-8').toString('base64');
}

function ensureTrailingSlash(url) {
  return url.endsWith('/') ? url : `${url}/`;
}

// ==================== API 请求封装 ====================

async function apiFetch(params) {
  const { baseUrl, endpoint, body, token, timeoutMs, label } = params;
  const base = ensureTrailingSlash(baseUrl);
  const url = new URL(endpoint, base);
  const bodyStr = JSON.stringify(body);

  const headers = {
    'Content-Type': 'application/json',
    'AuthorizationType': 'ilink_bot_token',
    'X-WECHAT-UIN': randomWechatUin(),
  };

  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers,
    body: bodyStr,
  });

  const rawText = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawText}`);
  const data = JSON.parse(rawText);
  if (data.ret !== 0 && data.ret !== undefined) {
    console.warn(`[${label}] Warning: API returned non-zero ret: ${rawText}`);
  }
  return data;
}

// ==================== 媒体上传逻辑 ====================

/** 获取上传预签名 URL */
async function getUploadUrl(params) {
  return apiFetch({
    baseUrl: CONFIG.baseUrl,
    endpoint: 'ilink/bot/getuploadurl',
    token: CONFIG.token,
    label: 'getUploadUrl',
    body: {
      ...params,
      base_info: { channel_version: 'standalone-1.0.0' }
    }
  });
}

/** 上传二进制流到 CDN */
async function uploadToCdn(buffer, uploadParam, filekey, aeskey) {
  const ciphertext = encryptAesEcb(buffer, aeskey);
  const cdnUrl = `${CONFIG.cdnBaseUrl}/upload?encrypted_query_param=${encodeURIComponent(uploadParam)}&filekey=${encodeURIComponent(filekey)}`;

  const res = await fetch(cdnUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(ciphertext),
  });

  if (!res.ok) throw new Error(`CDN upload failed: ${res.status}`);
  const downloadParam = res.headers.get('x-encrypted-param');
  if (!downloadParam) throw new Error('CDN response missing x-encrypted-param');
  return downloadParam;
}

// ==================== 业务发送函数 ====================

/** 发送文本消息 */
async function sendTextMessage(to, text) {
  return apiFetch({
    baseUrl: CONFIG.baseUrl,
    endpoint: 'ilink/bot/sendmessage',
    token: CONFIG.token,
    label: 'sendText',
    body: {
      msg: {
        to_user_id: to,
        client_id: generateClientId(),
        message_type: MessageType.BOT,
        message_state: MessageState.FINISH,
        item_list: [{ type: MessageItemType.TEXT, text_item: { text } }],
        base_info: { channel_version: 'standalone-1.0.0' }
      }
    }
  });
}

/** 发送图片或文件 */
async function sendMediaMessage(to, filePath, isImage = true) {
  const content = await fs.readFile(filePath);
  const rawsize = content.length;
  const rawfilemd5 = crypto.createHash('md5').update(content).digest('hex');
  const filesize = aesEcbPaddedSize(rawsize);
  const filekey = crypto.randomBytes(16).toString('hex');
  const aeskey = crypto.randomBytes(16);

  console.log(`[media] 准备上传: ${filePath} (${rawsize} 字节)...`);

  // 1. 获取上传参数
  const uploadInfo = await getUploadUrl({
    filekey,
    media_type: isImage ? UploadMediaType.IMAGE : UploadMediaType.FILE,
    to_user_id: to,
    rawsize,
    rawfilemd5,
    filesize,
    no_need_thumb: true,
    aeskey: aeskey.toString('hex'),
  });

  // 2. 上传到 CDN
  const downloadParam = await uploadToCdn(content, uploadInfo.upload_param, filekey, aeskey);
  console.log(`[media] 上传成功，正在发送消息...`);

  // 3. 发送消息
  const item = isImage ? {
    type: MessageItemType.IMAGE,
    image_item: {
      media: {
        encrypt_query_param: downloadParam,
        aes_key: Buffer.from(aeskey.toString('hex')).toString('base64'),
        encrypt_type: 1
      },
      mid_size: filesize
    }
  } : {
    type: MessageItemType.FILE,
    file_item: {
      media: {
        encrypt_query_param: downloadParam,
        aes_key: Buffer.from(aeskey.toString('hex')).toString('base64'),
        encrypt_type: 1
      },
      file_name: path.basename(filePath),
      len: String(rawsize)
    }
  };

  return apiFetch({
    baseUrl: CONFIG.baseUrl,
    endpoint: 'ilink/bot/sendmessage',
    token: CONFIG.token,
    label: 'sendMedia',
    body: {
      msg: {
        to_user_id: to,
        client_id: generateClientId(),
        message_type: MessageType.BOT,
        message_state: MessageState.FINISH,
        item_list: [item],
        base_info: { channel_version: 'standalone-1.0.0' }
      }
    }
  });
}

// ==================== 主程序 ====================

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0]; // --text, --image, --file
  const value = args[1];

  if (!mode || !value) {
    console.log(`
用法:
  node standalone-send.mjs --text "消息内容"
  node standalone-send.mjs --image "/路径/到/图片.png"
  node standalone-send.mjs --file "/路径/到/文件.zip"
`);
    process.exit(0);
  }

  try {
    let result;
    if (mode === '--text') {
      result = await sendTextMessage(CONFIG.target, value);
    } else if (mode === '--image') {
      result = await sendMediaMessage(CONFIG.target, value, true);
    } else if (mode === '--file') {
      result = await sendMediaMessage(CONFIG.target, value, false);
    } else {
      console.error('未知模式:', mode);
      process.exit(1);
    }

    console.log('\n✅ 执行成功！');
    if (result) console.log('响应:', JSON.stringify(result));
  } catch (err) {
    console.error('\n❌ 执行失败!');
    console.error(`错误详情: ${err.message}`);
    process.exit(1);
  }
}

main();
