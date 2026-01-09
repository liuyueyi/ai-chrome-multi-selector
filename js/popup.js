// popup.js - 管理插件弹出窗口

// 获取存储API，优先使用sync，备选local
const storage = chrome.storage && chrome.storage.sync ? chrome.storage.sync :
    chrome.storage && chrome.storage.local ? chrome.storage.local :
        {
            // 提供基本的模拟实现以防万一
            get: function (defaults, callback) {
                const result = {};
                for (let key in defaults) {
                    try {
                        const item = localStorage.getItem(key);
                        result[key] = item ? JSON.parse(item) : defaults[key];
                    } catch (e) {
                        console.warn('Failed to parse localStorage item for key:', key, e);
                        result[key] = defaults[key];
                    }
                }
                callback(result);
            },
            set: function (items, callback) {
                try {
                    for (let key in items) {
                        localStorage.setItem(key, JSON.stringify(items[key]));
                    }
                    if (callback) callback();
                } catch (e) {
                    console.error('Failed to save to localStorage:', e);
                    if (callback) callback(e);
                }
            }
        };

// 默认设置
const defaults = {
    highlightColor: 'blue',
    highlightOpacity: '0.5',
    copyOrder: 'selection',  // 默认按选中顺序复制
    sideBarEnabled: true,  // 默认开启侧边选中区
    shortcuts: {
        multiSelect: { enabled: true },
        areaSelect: { enabled: true },
        copy: { enabled: true }
    }
};

let settings = JSON.parse(JSON.stringify(defaults));

// 页面加载完成后初始化
window.addEventListener('DOMContentLoaded', function () {
    initializePopup();
});

function initializePopup() {
    // 加载保存的设置
    loadSettings();

    // 绑定事件监听器
    bindEventListeners();

    // 检查插件状态
    checkExtensionStatus();
}

function checkExtensionStatus() {
    // 发送消息给content script获取状态
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        chrome.tabs.sendMessage(tabs[0].id, { action: "getStatus" }, function (response) {
            if (response) {
                // 更新界面显示实际的状态
                if (response.multiSelectEnabled !== undefined && response.areaSelectEnabled !== undefined) {
                    let statusText = [];
                    if (response.multiSelectEnabled) statusText.push('多选高亮');
                    if (response.areaSelectEnabled) statusText.push('区域选择');

                    if (statusText.length === 0) {
                        document.querySelector('.status-indicator span').textContent = '插件功能已禁用';
                    } else {
                        document.querySelector('.status-indicator span').textContent = `插件功能: ${statusText.join(' + ')}`;
                    }
                } else {
                    document.querySelector('.status-indicator span').textContent = '插件始终保持开启状态';
                }
            }
        });
    });
}

function loadSettings() {
    // 加载高亮颜色设置和快捷键设置
    const defaults = { multiCursorSettings: {} };

    storage.get(defaults, (result) => {
        const savedSettings = result.multiCursorSettings || {};

        console.log('配置Saved settings:', savedSettings);

        settings = {
            ...defaults,
            ...savedSettings,
            shortcuts: { ...defaults.shortcuts, ...(savedSettings.shortcuts || {}) }
        };

        // 确保所有必需的设置结构都存在
        if (!settings.shortcuts) {
            settings.shortcuts = {};
        }

        // 确保每个快捷方式都有enabled属性
        for (const action in defaults.shortcuts) {
            if (!settings.shortcuts[action]) {
                settings.shortcuts[action] = {};
            }
            if (settings.shortcuts[action].enabled === undefined) {
                settings.shortcuts[action].enabled = defaults.shortcuts[action].enabled;
            }
        }

        const colorSelect = document.getElementById('highlightColor');
        const opacitySelect = document.getElementById('highlightOpacity');
        const copyOrderSelect = document.getElementById('copyOrder');
        const sidebarToggle = document.getElementById('showSidebar');

        if (colorSelect) {
            colorSelect.value = settings.highlightColor;
        }
        if (opacitySelect) {
            opacitySelect.value = settings.highlightOpacity;
        }
        if (copyOrderSelect) {
            copyOrderSelect.value = settings.copyOrder || 'selection';
        }
        if (sidebarToggle) {
            sidebarToggle.checked = settings.sideBarEnabled !== false;  // 默认为true
        }

        // 渲染快捷键
        renderShortcuts();
    });
}

function saveSettings() {
    // 保存设置到storage
    const colorSelect = document.getElementById('highlightColor');
    const opacitySelect = document.getElementById('highlightOpacity');
    const copyOrderSelect = document.getElementById('copyOrder');
    const sidebarToggle = document.getElementById('showSidebar');

    if (colorSelect && opacitySelect) {
        settings.highlightColor = colorSelect.value;
        settings.highlightOpacity = opacitySelect.value;

        if (copyOrderSelect) {
            settings.copyOrder = copyOrderSelect.value;
        }
        if (sidebarToggle) {
            settings.sideBarEnabled = sidebarToggle.checked;
        }

        storage.set({ multiCursorSettings: settings }, (error) => {
            if (error) {
                console.error('Error saving settings:', error);
            }
        });

        // 通知content script更新样式
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            if (tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, {
                    action: "updateStyles",
                    color: settings.highlightColor,
                    opacity: settings.highlightOpacity
                });

                // 同时发送设置更新
                chrome.tabs.sendMessage(tabs[0].id, {
                    action: "updateSettings",
                    highlightColor: settings.highlightColor,
                    highlightOpacity: settings.highlightOpacity,
                    copyOrder: settings.copyOrder,
                    sideBarEnabled: settings.sideBarEnabled
                });
            }
        });

        // 显示保存提示
        showToast('设置已保存');
    }
}

function saveShortcutSettings() {
    // 保存快捷键启用状态到storage
    const shortcutToggles = document.querySelectorAll('.shortcut-toggle');

    shortcutToggles.forEach(toggle => {
        const action = toggle.closest('.shortcut-item').dataset.action;
        // 确保settings.shortcuts[action]存在，如果不存在则创建
        if (!settings.shortcuts[action]) {
            settings.shortcuts[action] = {};
        }
        settings.shortcuts[action].enabled = toggle.checked;
    });

    storage.set({ multiCursorSettings: settings }, (error) => {
        if (error) {
            console.error('Error saving settings:', error);
        }
    });

    // 将设置同步到content script
    const multiSelectEnabled = settings.shortcuts.multiSelect?.enabled !== false;
    const areaSelectEnabled = settings.shortcuts.areaSelect?.enabled !== false;

    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        if (tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, {
                action: "updateSettings",
                multiSelectEnabled: multiSelectEnabled,
                areaSelectEnabled: areaSelectEnabled
            });
        }
    });
}

function showToast(message) {
    const toast = document.getElementById('toast');
    if (toast) {
        toast.textContent = message;
        toast.classList.add('show');

        setTimeout(() => {
            toast.classList.remove('show');
        }, 2000);
    }
}

function resetToDefaults() {
    const colorSelect = document.getElementById('highlightColor');
    const opacitySelect = document.getElementById('highlightOpacity');

    if (colorSelect && opacitySelect) {
        // 重置为默认设置
        settings = JSON.parse(JSON.stringify(defaults));

        // 确保所有必需的设置结构都存在
        if (!settings.shortcuts) {
            settings.shortcuts = {};
        }

        // 确保每个快捷方式都有enabled属性
        for (const action in defaults.shortcuts) {
            if (!settings.shortcuts[action]) {
                settings.shortcuts[action] = {};
            }
            if (settings.shortcuts[action].enabled === undefined) {
                settings.shortcuts[action].enabled = defaults.shortcuts[action].enabled;
            }
        }

        colorSelect.value = settings.highlightColor;
        opacitySelect.value = settings.highlightOpacity;

        const sidebarToggle = document.getElementById('showSidebar');
        if (sidebarToggle) {
            sidebarToggle.checked = settings.sideBarEnabled !== false;  // 默认为true
        }

        // 保存并更新UI
        storage.set({ multiCursorSettings: settings }, (error) => {
            if (error) {
                console.error('Error saving settings:', error);
            }
        });
        renderShortcuts();

        // 显示重置提示
        showToast('已重置为默认设置');
    }
}

// 渲染快捷键列表
function renderShortcuts() {
    // 获取所有快捷键项并更新它们的显示
    const shortcutItems = document.querySelectorAll('.shortcut-item');

    shortcutItems.forEach(item => {
        const action = item.dataset.action;
        const shortcut = settings.shortcuts[action];

        if (shortcut) {
            // 设置开关状态
            const toggle = item.querySelector('.shortcut-toggle');
            if (toggle) {
                toggle.checked = shortcut.enabled;
            }
        }
    });
}

function bindEventListeners() {
    // 绑定设置保存事件
    const colorSelect = document.getElementById('highlightColor');
    const opacitySelect = document.getElementById('highlightOpacity');
    const copyOrderSelect = document.getElementById('copyOrder');

    if (colorSelect) {
        colorSelect.addEventListener('change', saveSettings);
    }
    if (opacitySelect) {
        opacitySelect.addEventListener('change', saveSettings);
    }
    if (copyOrderSelect) {
        copyOrderSelect.addEventListener('change', saveSettings);
    }

    const sidebarToggle = document.getElementById('showSidebar');
    if (sidebarToggle) {
        sidebarToggle.addEventListener('change', saveSettings);
    }

    // 绑定重置按钮事件
    const resetBtn = document.getElementById('reset-btn');
    if (resetBtn) {
        resetBtn.addEventListener('click', resetToDefaults);
    }

    // 绑定快捷键开关事件
    document.querySelectorAll('.shortcut-toggle').forEach(toggle => {
        toggle.addEventListener('change', function () {
            saveShortcutSettings();
            showToast('快捷键设置已保存');
        });
    });

    // 绑定Tab切换功能
    document.querySelectorAll('.tab').forEach(tab => {
        tab.addEventListener('click', function () {
            // 移除所有tab和内容的active类
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

            // 为当前tab添加active类
            this.classList.add('active');

            // 显示对应的tab内容
            const tabName = this.getAttribute('data-tab');
            document.getElementById(`${tabName}-tab`).classList.add('active');
        });
    });
}