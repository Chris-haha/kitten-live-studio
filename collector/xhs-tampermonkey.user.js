// ==UserScript==
// @name         小红书直播弹幕/礼物采集器 (AI 互动直播)
// @namespace    http://127.0.0.1:3000/
// @version      1.0.0
// @description  监听小红书网页直播间/主播中控台 DOM 新增弹幕、礼物和点赞，实时推送到本地调度服务
// @match        *://*.xiaohongshu.com/*
// @match        *://ark.xiaohongshu.com/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      localhost
// ==/UserScript==

(function () {
  'use strict';

  const API_URL = 'http://127.0.0.1:3000/api/event';
  const PROCESSED_ATTR = 'data-xhs-ai-pushed';

  // 小红书网页版/中控台评论区常见选择器（如平台改版，可直接在此数组补充）
  const CHAT_CONTAINER_SELECTORS = [
    '[class*="comment-list"]',
    '[class*="chat-list"]',
    '[class*="message-list"]',
    '[class*="barrage"]',
    '.live-comment-list'
  ];

  let pushedCount = 0;
  let lastStatus = '等待评论区加载...';

  // 左下角悬浮状态条
  const badge = document.createElement('div');
  badge.style.cssText = [
    'position:fixed',
    'left:12px',
    'bottom:12px',
    'z-index:999999',
    'padding:8px 12px',
    'border-radius:10px',
    'background:rgba(15,17,23,0.86)',
    'color:#7ee787',
    'font:12px/1.4 -apple-system,BlinkMacSystemFont,sans-serif',
    'border:1px solid rgba(126,231,135,0.4)',
    'cursor:pointer',
    'user-select:none'
  ].join(';');
  badge.title = '点击发送一条测试弹幕 (888) 到本地服务';
  badge.addEventListener('click', () => {
    pushEvent({ type: 'danmaku', user: '油猴测试', text: '888' });
  });
  document.body.appendChild(badge);

  function renderBadge() {
    badge.textContent = `🤖 AI直播采集: ${lastStatus} | 已推 ${pushedCount} 条 (点此测试)`;
  }
  renderBadge();

  function pushEvent(payload) {
    const body = JSON.stringify({ ...payload, source: 'xhs-tampermonkey' });
    if (typeof GM_xmlhttpRequest === 'function') {
      GM_xmlhttpRequest({
        method: 'POST',
        url: API_URL,
        headers: { 'Content-Type': 'application/json' },
        data: body,
        onload: () => {
          pushedCount += 1;
          lastStatus = '已连接本地服务';
          renderBadge();
        },
        onerror: () => {
          lastStatus = '连接失败(请先启动 node server.js)';
          renderBadge();
        }
      });
    } else {
      fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      })
        .then(() => {
          pushedCount += 1;
          lastStatus = '已连接本地服务';
          renderBadge();
        })
        .catch(() => {
          lastStatus = '连接失败(请先启动 node server.js)';
          renderBadge();
        });
    }
  }

  function parseLine(rawText) {
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text || text.length > 160) return null;

    // 1. 礼物提示：如 "姜姜糖糖 送出 人气票 x1" / "xxx 送出了 烤肠"
    const giftMatch = text.match(/^(.+?)\s*送出(?:了)?\s*([^\sx×*]+)(?:\s*[x×*]\s*(\d+))?/);
    if (giftMatch) {
      return {
        type: 'gift',
        user: giftMatch[1].trim(),
        giftName: giftMatch[2].trim(),
        count: Number(giftMatch[3] || 1)
      };
    }

    // 2. 关注提示：如 "爱喝咖啡的橘子 关注了主播" / "凯小法 关注了主播"
    const followMatch = text.match(/^(.+?)\s*关注了(?:主播|你)?/);
    if (followMatch) {
      return {
        type: 'follow',
        user: followMatch[1].trim()
      };
    }

    // 3. 点赞提示：如 "菠萝布丁 为主播点赞了"
    const likeMatch = text.match(/^(.+?)\s*(?:为主播)?点赞/);
    if (likeMatch) {
      return {
        type: 'like',
        user: likeMatch[1].trim(),
        count: 1
      };
    }

    // 3. 普通弹幕：如 "农夫三拳有点疼：888" 或 "潇星: 666"
    const chatMatch = text.match(/^([^：:]{1,24})[：:]\s*(.+)$/);
    if (chatMatch) {
      return {
        type: 'danmaku',
        user: chatMatch[1].trim(),
        text: chatMatch[2].trim()
      };
    }

    // 兜底：直接包含数字指令时也尝试匹配
    if (/(666|777|888|喂猫|喝水|小蛋糕|泡菜)/.test(text)) {
      return { type: 'danmaku', user: '直播间观众', text };
    }

    return null;
  }

  function processNode(node) {
    if (!(node instanceof HTMLElement)) return;
    if (node.getAttribute(PROCESSED_ATTR) === '1') return;

    const text = (node.innerText || node.textContent || '').trim();
    if (!text) return;

    // 避免处理整个列表容器，只处理单条消息节点
    if (node.children.length > 8) return;

    const parsed = parseLine(text);
    if (!parsed) return;

    node.setAttribute(PROCESSED_ATTR, '1');
    pushEvent(parsed);
  }

  function findContainer() {
    for (const sel of CHAT_CONTAINER_SELECTORS) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  let observer = null;
  function attachObserver() {
    const target = findContainer();
    if (!target) {
      lastStatus = '未找到评论区(持续检测中)';
      renderBadge();
      return false;
    }

    if (observer) observer.disconnect();
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const added of m.addedNodes) {
          processNode(added);
          if (added instanceof HTMLElement) {
            added.querySelectorAll('div, li, p').forEach(processNode);
          }
        }
      }
    });

    observer.observe(target, { childList: true, subtree: true });
    lastStatus = '监听评论区中';
    renderBadge();
    return true;
  }

  // 页面为 SPA，定时重检直到挂载评论区
  const timer = setInterval(() => {
    if (attachObserver()) {
      clearInterval(timer);
    }
  }, 2000);
})();
