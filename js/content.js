// content.js - 自定义存储选择功能的核心实现
(function () {
    // 检查是否已经在页面中注入了选择功能
    if (window.customSelectionInjected) {
        return;
    }
    window.customSelectionInjected = true;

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

    // 自定义存储选择管理类
    class CustomSelectionManager {
        constructor() {
            this.container = null;
            this.multiSelectEnabled = true;  // Ctrl+Click多选高亮功能
            this.areaSelectEnabled = true;  // Shift+Alt+Click区域选择功能
            this.highlightColor = '#007bff';  // 默认高亮颜色
            this.highlightOpacity = '0.3';  // 默认高亮透明度
            this.copyOrder = 'selection';  // 默认按选中顺序复制
            this.storedSelections = [];  // 使用自定义存储保存选择区域
            this.isSelecting = false;  // 是否正在选择
            this.startX = 0;  // 选择起始X坐标
            this.startY = 0;  // 选择起始Y坐标
            this.currentSelectionRect = null;  // 当前选择矩形
            this.tempContainer = null;  // 临时容器

            // 从存储加载初始设置
            this.loadSettingsFromStorage();

            this.init();
        }

        init() {
            // 创建选择容器
            this.container = document.createElement('div');
            this.container.className = 'multicursor-container';
            // 设置容器样式以避免影响页面交互
            this.container.style.pointerEvents = 'none';
            document.body.appendChild(this.container);

            // 绑定事件监听器
            this.bindEvents();
        }

        bindEvents() {
            // 监听普通Click清空之前的选择
            document.addEventListener('click', this.handleNormalClick.bind(this), true);

            // 监听Ctrl+Click新增选择区域
            document.addEventListener('click', this.handleCtrlClick.bind(this), true);

            // 监听Shift+Alt+鼠标事件进行矩形区域选择
            document.addEventListener('mousedown', this.handleMouseDown.bind(this), true);
            document.addEventListener('mousemove', this.handleMouseMove.bind(this), true);
            document.addEventListener('mouseup', this.handleMouseUp.bind(this), true);

            // 监听复制事件以支持多选内容复制
            document.addEventListener('copy', this.handleCopy.bind(this), true);

            // 监听消息
            chrome.runtime.onMessage.addListener(this.handleMessage.bind(this));
        }

        // 处理Ctrl+Click事件 - 新增一个选中区域，保留之前的选中状态
        handleCtrlClick(event) {
            if (!this.multiSelectEnabled || !event.ctrlKey || this.isInputElement(event.target)) {
                return;
            }

            // 如果同时按下了Shift和Alt键，则不处理Ctrl+Click事件
            if (event.shiftKey && event.altKey) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            // 使用window.getSelection()获取精确的选中区域
            const selection = window.getSelection();
            this.addCurrentSelection(selection);
        }

        // 处理普通Click事件 - 清空之前保存的选中信息
        handleNormalClick(event) {
            // 如果不是Ctrl+Click或Shift+Alt+Click，则清空之前保存的选中信息
            if (!event.ctrlKey && !(event.shiftKey && event.altKey)) {
                this.clearAllSelections();
            }
        }

        // 处理鼠标按下事件
        handleMouseDown(event) {
            if (!this.areaSelectEnabled || !event.shiftKey || !event.altKey) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            // 开始矩形选择
            this.isSelecting = true;
            this.startX = event.clientX;
            this.startY = event.clientY;

            // 创建临时选择矩形
            this.createSelectionRectangle();
        }

        // 处理鼠标移动事件
        handleMouseMove(event) {
            if (!this.isSelecting) return;

            event.preventDefault();
            event.stopPropagation();

            // 更新选择矩形
            this.updateSelectionRectangle(event.clientX, event.clientY);
        }

        // 处理鼠标抬起事件
        handleMouseUp(event) {
            if (!this.isSelecting) return;

            event.preventDefault();
            event.stopPropagation();

            // 结束矩形选择，高亮区域内的文本
            this.endSelection(event.clientX, event.clientY);

            this.isSelecting = false;
        }

        // 创建选择矩形
        createSelectionRectangle() {
            // 创建临时容器来放置选择矩形
            this.tempContainer = document.createElement('div');
            this.tempContainer.style.position = 'fixed';
            this.tempContainer.style.top = '0';
            this.tempContainer.style.left = '0';
            this.tempContainer.style.width = '100%';
            this.tempContainer.style.height = '100%';
            this.tempContainer.style.pointerEvents = 'none';
            this.tempContainer.style.zIndex = '9999';

            this.currentSelectionRect = document.createElement('div');
            this.currentSelectionRect.style.position = 'absolute';
            this.currentSelectionRect.style.border = '1px dashed #007bff';
            this.currentSelectionRect.style.backgroundColor = 'rgba(0, 123, 255, 0.2)';
            this.currentSelectionRect.style.pointerEvents = 'none';

            this.tempContainer.appendChild(this.currentSelectionRect);
            document.body.appendChild(this.tempContainer);
        }

        // 更新选择矩形
        updateSelectionRectangle(endX, endY) {
            if (!this.currentSelectionRect) return;

            const startX = this.startX;
            const startY = this.startY;

            // 计算矩形的位置和尺寸
            const left = Math.min(startX, endX);
            const top = Math.min(startY, endY);
            const width = Math.abs(endX - startX);
            const height = Math.abs(endY - startY);

            // 更新矩形样式
            this.currentSelectionRect.style.left = left + 'px';
            this.currentSelectionRect.style.top = top + 'px';
            this.currentSelectionRect.style.width = width + 'px';
            this.currentSelectionRect.style.height = height + 'px';
        }

        // 结束选择并高亮区域内的文本
        endSelection(endX, endY) {
            if (this.currentSelectionRect && this.tempContainer) {
                // 移除临时矩形
                document.body.removeChild(this.tempContainer);
                this.currentSelectionRect = null;
                this.tempContainer = null;
            }

            // 计算最终选择区域
            const startX = this.startX;
            const startY = this.startY;

            const left = Math.min(startX, endX);
            const top = Math.min(startY, endY);
            const width = Math.abs(endX - startX);
            const height = Math.abs(endY - startY);

            // 获取区域内的文本节点并高亮
            this.highlightTextInRectangle(left, top, width, height);
        }

        // 高亮矩形区域内的文本
        highlightTextInRectangle(left, top, width, height) {
            // 定义选择区域
            const selectionRect = {
                left: left,
                top: top,
                right: left + width,
                bottom: top + height
            };

            // 获取页面中所有文本节点
            const allTextNodes = this.getAllTextNodes();

            // 遍历所有文本节点，找到与选择矩形相交的文本
            allTextNodes.forEach(node => {
                try {
                    const text = node.textContent;
                    if (!text || text.trim() === '') return;

                    // 获取文本节点的边界矩形
                    const range = document.createRange();
                    range.selectNodeContents(node);
                    const nodeRect = range.getBoundingClientRect();

                    // 检查文本节点是否与选择矩形相交
                    if (this.isInSelectionRect(nodeRect, selectionRect)) {
                        // 精确计算矩形与文本节点的交集部分
                        this.highlightRectIntersection(node, selectionRect);
                    }
                } catch (e) {
                    // 忽略错误
                }
            });
        }

        // 检查矩形是否在选择区域内
        isInSelectionRect(nodeRect, selectionRect) {
            // 检查两个矩形是否相交
            return !(nodeRect.right < selectionRect.left ||
                nodeRect.left > selectionRect.right ||
                nodeRect.bottom < selectionRect.top ||
                nodeRect.top > selectionRect.bottom);
        }

        // 清空所有选择
        clearAllSelections() {
            // 移除所有选择元素
            this.storedSelections.forEach(selection => {
                if (selection.element && selection.element.parentNode) {
                    // 将高亮span中的内容移回原文档
                    const parent = selection.element.parentNode;
                    const content = selection.element.childNodes;

                    // 将子节点移回父节点
                    while (content.length > 0) {
                        parent.insertBefore(content[0], selection.element);
                    }

                    // 移除高亮span
                    parent.removeChild(selection.element);
                }
            });

            // 清空存储
            this.storedSelections = [];
        }

        // 添加当前选择到存储中
        addCurrentSelection(selection) {
            // 遍历选择的所有范围
            for (let i = 0; i < selection.rangeCount; i++) {
                const range = selection.getRangeAt(i);

                // 克隆范围以避免影响原始选择
                const clonedRange = range.cloneRange();

                // 跳过空的选择
                if (clonedRange.toString().trim() === '') continue;

                // 检查范围是否跨越多个节点
                if (this.isRangeCrossMultipleNodes(clonedRange)) {
                    // 如果跨越多个节点，分别处理每个文本节点
                    this.handleCrossNodeSelection(clonedRange, range);
                } else {
                    // 如果不跨越节点，正常使用span包装
                    const highlightSpan = document.createElement('span');
                    highlightSpan.className = 'multicursor-highlight';
                    highlightSpan.style.backgroundColor = this.getHighlightStyle();
                    highlightSpan.style.borderRadius = '2px';

                    // 将选中内容包装在高亮span中
                    try {
                        clonedRange.surroundContents(highlightSpan);

                        // 保存选择到自定义存储
                        this.storedSelections.push({
                            element: highlightSpan,  // 保存高亮元素
                            range: clonedRange,
                            text: clonedRange.toString(),
                            originalRange: range  // 保存原始范围
                        });
                    } catch (e) {
                        // 如果无法包装，分割处理
                        this.handleCrossNodeSelection(clonedRange, range);
                    }
                }
            }
        }

        // 获取元素内的所有文本节点
        getTextNodesIn(node) {
            const textNodes = [];
            const walker = document.createTreeWalker(
                node,
                NodeFilter.SHOW_TEXT,
                null,
                false
            );

            let current;
            while (current = walker.nextNode()) {
                if (current.nodeValue.trim() !== '') {
                    textNodes.push(current);
                }
            }

            return textNodes;
        }

        // 获取页面中所有文本节点
        getAllTextNodes() {
            const textNodes = [];
            const walker = document.createTreeWalker(
                document.body,
                NodeFilter.SHOW_TEXT,
                null,
                false
            );

            let current;
            while (current = walker.nextNode()) {
                if (current.nodeValue.trim() !== '') {
                    textNodes.push(current);
                }
            }

            return textNodes;
        }

        // 检查矩形是否在选择区域内
        isInSelectionRect(nodeRect, selectionRect) {
            return !(nodeRect.right < selectionRect.left ||
                nodeRect.left > selectionRect.right ||
                nodeRect.bottom < selectionRect.top ||
                nodeRect.top > selectionRect.bottom);
        }

        // 高亮矩形与文本节点的交集部分
        highlightRectIntersection(node, selectionRect) {
            const text = node.textContent;
            if (!text || text.trim() === '') return;

            try {
                // 遍历文本节点的每个字符，找到在矩形选择区域内的部分
                let startIdx = -1;
                let endIdx = -1;

                // 用于追踪连续的在选择矩形内的字符段
                let currentSegmentStart = -1;

                for (let i = 0; i < text.length; i++) {
                    try {
                        // 创建包含单个字符的范围
                        const charRange = document.createRange();
                        charRange.setStart(node, i);
                        // 确保不超出文本长度
                        if (i + 1 <= text.length) {
                            charRange.setEnd(node, i + 1);
                        } else {
                            continue;
                        }

                        const charRect = charRange.getBoundingClientRect();

                        if (charRect.width > 0 && charRect.height > 0 &&
                            this.isCharInSelectionRect(charRect, selectionRect)) {
                            // 字符在选择矩形内
                            if (currentSegmentStart === -1) {
                                currentSegmentStart = i;  // 开始一个新的段
                            }

                            // 更新全局开始和结束位置
                            if (startIdx === -1) startIdx = i;
                            endIdx = i + 1;
                        } else {
                            // 字符不在选择矩形内，处理当前段
                            if (currentSegmentStart !== -1) {
                                // 高亮当前段
                                this.highlightSegment(node, currentSegmentStart, i, selectionRect);
                                currentSegmentStart = -1;  // 重置当前段
                            }
                        }
                    } catch (e) {
                        // 如果无法设置范围，跳过此字符
                        continue;
                    }
                }

                // 处理最后一个段（如果文本以在矩形内的字符结尾）
                if (currentSegmentStart !== -1) {
                    this.highlightSegment(node, currentSegmentStart, text.length, selectionRect);
                }

                // 如果找到了在矩形内的文本范围，则高亮这部分
                if (startIdx !== -1 && endIdx > startIdx) {
                    // 注意：这里我们已经通过highlightSegment处理了各个段，所以不需要再次高亮
                    // 如果需要整体高亮（当整个文本都在矩形内时），可以在这里处理
                }
            } finally {
                // 没有临时元素需要清理
            }
        }

        // 高亮一个连续的文本段
        highlightSegment(node, startIdx, endIdx, selectionRect) {
            if (startIdx >= endIdx) return;

            // 检查段的边界是否在选择矩形内
            try {
                const range = document.createRange();
                range.setStart(node, startIdx);
                range.setEnd(node, endIdx);

                // 获取整个段的边界矩形
                const segmentRect = range.getBoundingClientRect();

                // 如果整个段都在选择矩形内，直接高亮
                if (this.isSegmentFullyInSelectionRect(segmentRect, selectionRect)) {
                    this.applyHighlightToRange(range);
                } else {
                    // 否则，逐字符检查，只高亮在矩形内的部分
                    this.highlightSegmentCharacters(node, startIdx, endIdx, selectionRect);
                }
            } catch (e) {
                // 如果无法处理范围，尝试字符级处理
                this.highlightSegmentCharacters(node, startIdx, endIdx, selectionRect);
            }
        }

        // 逐字符高亮段
        highlightSegmentCharacters(node, startIdx, endIdx, selectionRect) {
            let i = startIdx;
            while (i < endIdx) {
                // 找到连续的在选择矩形内的字符序列
                let segmentStart = -1;
                let segmentEnd = -1;

                // 寻找下一个在矩形内的字符序列
                while (i < endIdx) {
                    try {
                        const charRange = document.createRange();
                        charRange.setStart(node, i);
                        charRange.setEnd(node, i + 1);

                        const charRect = charRange.getBoundingClientRect();

                        if (charRect.width > 0 && charRect.height > 0 &&
                            this.isCharInSelectionRect(charRect, selectionRect)) {
                            segmentStart = i;
                            // 找到连续的在矩形内的字符序列
                            while (i < endIdx) {
                                const nextCharRange = document.createRange();
                                nextCharRange.setStart(node, i);
                                nextCharRange.setEnd(node, i + 1);

                                const nextCharRect = nextCharRange.getBoundingClientRect();

                                if (nextCharRect.width > 0 && nextCharRect.height > 0 &&
                                    this.isCharInSelectionRect(nextCharRect, selectionRect)) {
                                    i++;
                                } else {
                                    break;
                                }
                            }
                            segmentEnd = i;

                            // 高亮找到的连续字符序列
                            if (segmentStart < segmentEnd) {
                                this.applyHighlightToRangeByIndices(node, segmentStart, segmentEnd);
                            }
                            break; // 找到一个序列后跳出，继续寻找下一个序列
                        } else {
                            i++;
                        }
                    } catch (e) {
                        i++;
                        continue;
                    }
                }
            }
        }

        // 检查段是否完全在选择矩形内
        isSegmentFullyInSelectionRect(segmentRect, selectionRect) {
            // 检查段的边界是否都在选择矩形内
            return segmentRect.left >= selectionRect.left &&
                segmentRect.right <= selectionRect.right &&
                segmentRect.top >= selectionRect.top &&
                segmentRect.bottom <= selectionRect.bottom;
        }

        // 应用高亮到指定范围
        applyHighlightToRange(range) {
            const highlightSpan = document.createElement('span');
            highlightSpan.className = 'multicursor-highlight';
            highlightSpan.style.backgroundColor = this.getHighlightStyle();

            try {
                range.surroundContents(highlightSpan);

                // 保存选择到自定义存储
                this.storedSelections.push({
                    element: highlightSpan,
                    range: range,
                    text: range.toString(),
                    originalRange: range
                });
            } catch (e) {
                // 如果无法包装，尝试提取内容
                const content = range.extractContents();
                if (content.textContent.trim() !== '') {
                    highlightSpan.appendChild(content);
                    range.insertNode(highlightSpan);

                    // 重新设置选择范围到新插入的节点
                    const newRange = document.createRange();
                    newRange.selectNodeContents(highlightSpan);

                    // 保存选择到自定义存储
                    this.storedSelections.push({
                        element: highlightSpan,
                        range: newRange,
                        text: highlightSpan.textContent,
                        originalRange: range
                    });
                }
            }
        }

        // 通过索引应用高亮到范围
        applyHighlightToRangeByIndices(node, startIdx, endIdx) {
            try {
                const range = document.createRange();
                range.setStart(node, startIdx);
                range.setEnd(node, endIdx);

                this.applyHighlightToRange(range);
            } catch (e) {
                // 忽略错误
            }
        }

        // 检查字符是否在选择矩形内
        isCharInSelectionRect(charRect, selectionRect) {
            // 检查字符矩形是否与选择矩形相交
            return !(charRect.right < selectionRect.left ||
                charRect.left > selectionRect.right ||
                charRect.bottom < selectionRect.top ||
                charRect.top > selectionRect.bottom);
        }

        // 高亮部分在选择区域内的文本
        highlightPartialTextInRectangle(node, selectionRect) {
            // 尝试更精确地识别部分在选择区域内的文本
            const text = node.textContent;

            if (!text || text.trim() === '') return;

            // 使用范围选择来精确确定哪些字符在选择区域内
            const range = document.createRange();
            range.setStart(node, 0);
            range.setEnd(node, node.length);

            // 检查整个范围的边界矩形是否与选择区域相交
            const fullRangeRect = range.getBoundingClientRect();

            if (this.isInSelectionRect(fullRangeRect, selectionRect)) {
                // 如果整个范围与选择区域相交，尝试逐字符检查
                this.processCharacterByCharacter(node, selectionRect);
            }
        }

        // 逐字符处理文本节点
        processCharacterByCharacter(node, selectionRect) {
            const text = node.textContent;
            let startIndex = 0;

            // 创建一个临时的隐藏元素来测量单个字符的位置
            const tempSpan = document.createElement('span');
            tempSpan.style.visibility = 'hidden';
            tempSpan.style.whiteSpace = 'pre';
            tempSpan.style.position = 'absolute';
            document.body.appendChild(tempSpan);

            try {
                // 遍历文本中的每个字符
                for (let i = 0; i <= text.length; i++) {
                    if (i === text.length) {
                        // 如果到达文本末尾且有未处理的文本段
                        if (startIndex < i) {
                            this.createHighlightRange(node, startIndex, i, selectionRect);
                        }
                        break;
                    }

                    // 检查当前字符是否在选择区域内
                    const charInRange = this.isCharacterInSelection(i, node, selectionRect, tempSpan);

                    if (!charInRange && startIndex < i) {
                        // 如果当前字符不在区域内，但前面有字符在区域内，则高亮前面的段
                        this.createHighlightRange(node, startIndex, i, selectionRect);
                        startIndex = i;
                    } else if (charInRange && startIndex === i) {
                        // 如果当前字符在区域内且是新段的开始
                        startIndex = i;
                    }
                }
            } finally {
                // 清理临时元素
                if (tempSpan.parentNode) {
                    tempSpan.parentNode.removeChild(tempSpan);
                }
            }
        }

        // 创建高亮范围
        createHighlightRange(node, startOffset, endOffset, selectionRect) {
            if (startOffset >= endOffset) return;

            try {
                const range = document.createRange();
                range.setStart(node, startOffset);
                range.setEnd(node, endOffset);

                // 检查范围的边界矩形是否与选择区域有交集
                const rangeRect = range.getBoundingClientRect();
                if (this.isInSelectionRect(rangeRect, selectionRect)) {
                    // 创建高亮span
                    const highlightSpan = document.createElement('span');
                    highlightSpan.className = 'multicursor-highlight';
                    highlightSpan.style.backgroundColor = this.getHighlightStyle();
                    highlightSpan.style.borderRadius = '2px';

                    try {
                        range.surroundContents(highlightSpan);

                        // 保存选择到自定义存储
                        this.storedSelections.push({
                            element: highlightSpan,
                            range: range,
                            text: range.toString(),
                            originalRange: range
                        });
                    } catch (e) {
                        // 如果无法包装，尝试提取内容并重新插入
                        const content = range.extractContents();
                        if (content.textContent.trim() !== '') {
                            highlightSpan.appendChild(content);
                            range.insertNode(highlightSpan);

                            // 重新设置选择范围到新插入的节点
                            const newRange = document.createRange();
                            newRange.selectNodeContents(highlightSpan);

                            // 保存选择到自定义存储
                            this.storedSelections.push({
                                element: highlightSpan,
                                range: newRange,
                                text: highlightSpan.textContent,
                                originalRange: range
                            });
                        }
                    }
                }
            } catch (e) {
                // 忽略错误
            }
        }

        // 检查特定位置的字符是否在选择区域内
        isCharacterInSelection(index, node, selectionRect, tempSpan) {
            if (index >= node.length) return false;

            try {
                // 为了测量字符位置，我们使用一种更实用的方法
                // 创建一个包含到当前字符的范围
                const range = document.createRange();
                range.setStart(node, 0);
                range.setEnd(node, index + 1);

                const beforeRange = document.createRange();
                beforeRange.setStart(node, 0);
                beforeRange.setEnd(node, index);

                // 获取字符的边界矩形
                const fullRect = range.getBoundingClientRect();
                const beforeRect = beforeRange.getBoundingClientRect();

                // 估算字符位置
                const charLeft = beforeRect.right || beforeRect.left;
                const charTop = fullRect.top;
                const charRight = fullRect.right;
                const charBottom = fullRect.bottom;

                const charRect = {
                    left: charLeft,
                    top: charTop,
                    right: charRight,
                    bottom: charBottom,
                    width: charRight - charLeft,
                    height: charBottom - charTop
                };

                return this.isInSelectionRect(charRect, selectionRect);
            } catch (e) {
                return false;
            }
        }

        // 处理复制事件 - 复制多选内容
        handleCopy(event) {
            // 即使功能被禁用，也允许复制功能，因为用户可能需要复制已存在的高亮内容
            // 获取所有被选择的文本
            const selectedText = this.getSelectedText();

            if (selectedText) {
                // 阻止默认复制行为
                event.preventDefault();

                // 设置剪贴板数据
                if (event.clipboardData) {
                    event.clipboardData.setData('text/plain', selectedText);
                } else {
                    // 兼容旧版本
                    event.clipboardData.setData('Text', selectedText);
                }
            }
        }

        // 检查范围是否跨越多个节点
        isRangeCrossMultipleNodes(range) {
            try {
                const startContainer = range.startContainer;
                const endContainer = range.endContainer;

                // 如果起始和结束容器不同，说明跨越了节点
                if (startContainer !== endContainer) {
                    return true;
                }

                // 如果起始和结束容器相同但类型不同（一个是元素节点，一个是文本节点），说明跨越了节点
                if (startContainer.nodeType !== endContainer.nodeType) {
                    return true;
                }

                // 如果都是元素节点且不相同，说明跨越了节点
                if (startContainer.nodeType === Node.ELEMENT_NODE &&
                    endContainer.nodeType === Node.ELEMENT_NODE &&
                    startContainer !== endContainer) {
                    return true;
                }

                // 如果起始容器是元素节点，而结束容器是其子节点，可能跨越了多个文本节点
                if (startContainer.nodeType === Node.ELEMENT_NODE &&
                    startContainer.contains(endContainer) &&
                    range.toString().includes(' ')) { // 如果选择的文本包含空格，可能跨越了多个文本节点
                    // 检查范围内是否包含多个文本节点
                    const walker = document.createTreeWalker(
                        range.commonAncestorContainer,
                        NodeFilter.SHOW_TEXT,
                        {
                            acceptNode: function (node) {
                                if (range.intersectsNode(node)) {
                                    return NodeFilter.FILTER_ACCEPT;
                                }
                                return NodeFilter.FILTER_REJECT;
                            }
                        },
                        false
                    );

                    let textNodeCount = 0;
                    let node;
                    while (node = walker.nextNode()) {
                        if (range.intersectsNode(node)) {
                            textNodeCount++;
                            if (textNodeCount > 1) {
                                return true;
                            }
                        }
                    }
                }

                return false;
            } catch (e) {
                return false;
            }
        }

        // 处理跨越多个节点的选择
        handleCrossNodeSelection(clonedRange, originalRange) {
            // 获取范围内的所有文本节点
            const textNodes = this.getTextNodesInRange(clonedRange);

            textNodes.forEach(textNode => {
                if (textNode.nodeType === Node.TEXT_NODE && textNode.textContent.trim() !== '') {
                    // 创建针对此文本节点的范围
                    const nodeRange = document.createRange();
                    nodeRange.selectNodeContents(textNode);

                    // 检查此文本节点的范围是否与原始选择范围有交集
                    if (this.rangesIntersect(clonedRange, nodeRange)) {
                        // 获取交集部分
                        this.highlightIntersection(textNode, clonedRange, originalRange);
                    }
                }
            });
        }

        // 获取范围内的所有文本节点
        getTextNodesInRange(range) {
            const textNodes = [];
            const walker = document.createTreeWalker(
                range.commonAncestorContainer,
                NodeFilter.SHOW_TEXT,
                {
                    acceptNode: function (node) {
                        if (range.intersectsNode(node)) {
                            return NodeFilter.FILTER_ACCEPT;
                        }
                        return NodeFilter.FILTER_REJECT;
                    }
                },
                false
            );

            let node;
            while (node = walker.nextNode()) {
                if (range.intersectsNode(node)) {
                    textNodes.push(node);
                }
            }

            return textNodes;
        }

        // 检查两个范围是否相交
        rangesIntersect(range1, range2) {
            try {
                // 检查范围是否有交集
                const isInRange1 = range1.compareBoundaryPoints(Range.END_TO_START, range2) <= 0 &&
                    range1.compareBoundaryPoints(Range.START_TO_END, range2) >= 0;

                const isInRange2 = range2.compareBoundaryPoints(Range.END_TO_START, range1) <= 0 &&
                    range2.compareBoundaryPoints(Range.START_TO_END, range1) >= 0;

                return isInRange1 || isInRange2 || range1.intersectsNode(range2.startContainer) || range1.intersectsNode(range2.endContainer);
            } catch (e) {
                // 备用检查方法
                return range1.intersectsNode(range2.startContainer) ||
                    range1.intersectsNode(range2.endContainer) ||
                    range2.intersectsNode(range1.startContainer) ||
                    range2.intersectsNode(range1.endContainer);
            }
        }

        // 高亮两个范围的交集部分
        highlightIntersection(textNode, selectionRange, originalRange) {
            // 如果文本节点完全在选择范围内，高亮整个节点
            if (this.isNodeCompletelyInRange(textNode, selectionRange)) {
                this.highlightEntireNode(textNode, originalRange);
                return;
            }

            try {
                // 准确计算文本节点在选择范围内的开始和结束偏移量
                let startOffset = 0;
                let endOffset = textNode.length;

                // 创建一个用于比较的范围
                const nodeRange = document.createRange();
                nodeRange.selectNodeContents(textNode);

                // 检查选择范围的起始点是否在此文本节点内
                if (selectionRange.startContainer === textNode) {
                    // 如果选择的起始就在当前文本节点，使用其起始偏移
                    startOffset = selectionRange.startOffset;
                } else {
                    // 如果选择起始不在当前文本节点，但选择范围覆盖此节点，则起始偏移为0
                    // 检查选择起始点是否在节点之前
                    const tempRange = document.createRange();
                    tempRange.setStart(selectionRange.startContainer, selectionRange.startOffset);
                    tempRange.setEnd(textNode, 0);

                    // 如果选择起始点在当前节点之前，那么当前节点的起始偏移为0
                    try {
                        if (tempRange.compareBoundaryPoints(Range.START_TO_END, nodeRange) <= 0) {
                            startOffset = 0;
                        }
                    } catch (e) {
                        // 如果比较失败，保持默认值
                    }
                }

                // 检查选择范围的结束点是否在此文本节点内
                if (selectionRange.endContainer === textNode) {
                    // 如果选择的结束就在当前文本节点，使用其结束偏移
                    endOffset = selectionRange.endOffset;
                } else {
                    // 如果选择结束不在当前文本节点，但选择范围覆盖此节点，则结束偏移为节点长度
                    // 检查选择结束点是否在节点之后
                    const tempRange2 = document.createRange();
                    tempRange2.setStart(textNode, textNode.length);
                    tempRange2.setEnd(selectionRange.endContainer, selectionRange.endOffset);

                    try {
                        if (tempRange2.compareBoundaryPoints(Range.END_TO_START, nodeRange) >= 0) {
                            endOffset = textNode.length;
                        }
                    } catch (e) {
                        // 如果比较失败，保持默认值
                    }
                }

                // 二次验证：确保偏移量在有效范围内
                startOffset = Math.max(0, Math.min(startOffset, textNode.length));
                endOffset = Math.max(0, Math.min(endOffset, textNode.length));

                // 确保startOffset小于endOffset
                if (startOffset < endOffset) {
                    this.highlightNodePart(textNode, startOffset, endOffset, originalRange);
                }
            } catch (e) {
                // 如果精确计算失败，至少尝试高亮整个节点
                this.highlightEntireNode(textNode, originalRange);
            }
        }

        // 检查节点是否完全在范围内
        isNodeCompletelyInRange(node, range) {
            try {
                const nodeRange = document.createRange();
                nodeRange.selectNodeContents(node);

                // 检查节点范围是否完全在选择范围内
                const startIn = range.compareBoundaryPoints(Range.START_TO_START, nodeRange) <= 0 &&
                    range.compareBoundaryPoints(Range.END_TO_START, nodeRange) >= 0;
                const endIn = range.compareBoundaryPoints(Range.START_TO_END, nodeRange) <= 0 &&
                    range.compareBoundaryPoints(Range.END_TO_END, nodeRange) >= 0;

                return startIn && endIn;
            } catch (e) {
                return false;
            }
        }

        // 高亮整个节点
        highlightEntireNode(textNode, originalRange) {
            if (textNode.textContent.trim() === '') return;

            const range = document.createRange();
            range.selectNodeContents(textNode);

            const highlightSpan = document.createElement('span');
            highlightSpan.className = 'multicursor-highlight';
            highlightSpan.style.backgroundColor = this.getHighlightStyle();
            highlightSpan.style.borderRadius = '2px';

            try {
                range.surroundContents(highlightSpan);

                // 保存选择到自定义存储
                this.storedSelections.push({
                    element: highlightSpan,
                    range: range,
                    text: range.toString(),
                    originalRange: originalRange
                });
            } catch (e) {
                // 如果无法直接包装，提取内容并包装
                const content = range.extractContents();
                if (content.textContent.trim() !== '') {
                    highlightSpan.appendChild(content);
                    range.insertNode(highlightSpan);

                    // 重新设置选择范围到新插入的节点
                    const newRange = document.createRange();
                    newRange.selectNodeContents(highlightSpan);

                    // 保存选择到自定义存储
                    this.storedSelections.push({
                        element: highlightSpan,
                        range: newRange,
                        text: highlightSpan.textContent,
                        originalRange: originalRange
                    });
                }
            }
        }

        // 高亮节点的一部分
        highlightNodePart(textNode, startOffset, endOffset, originalRange) {
            if (startOffset >= endOffset || startOffset >= textNode.length || endOffset > textNode.length) return;

            if (endOffset - startOffset <= 0) return;

            try {
                const range = document.createRange();
                range.setStart(textNode, startOffset);
                range.setEnd(textNode, endOffset);

                const highlightSpan = document.createElement('span');
                highlightSpan.className = 'multicursor-highlight';
                highlightSpan.style.backgroundColor = this.getHighlightStyle();
                highlightSpan.style.borderRadius = '2px';

                range.surroundContents(highlightSpan);

                // 保存选择到自定义存储
                this.storedSelections.push({
                    element: highlightSpan,
                    range: range,
                    text: range.toString(),
                    originalRange: originalRange
                });
            } catch (e) {
                // 如果无法包装部分节点，尝试提取内容
                try {
                    const range = document.createRange();
                    range.setStart(textNode, startOffset);
                    range.setEnd(textNode, endOffset);

                    const content = range.extractContents();
                    if (content.textContent.trim() !== '') {
                        const highlightSpan = document.createElement('span');
                        highlightSpan.className = 'multicursor-highlight';
                        highlightSpan.style.backgroundColor = this.getHighlightStyle();
                        highlightSpan.style.borderRadius = '2px';

                        highlightSpan.appendChild(content);
                        range.insertNode(highlightSpan);

                        // 重新设置选择范围到新插入的节点
                        const newRange = document.createRange();
                        newRange.selectNodeContents(highlightSpan);

                        // 保存选择到自定义存储
                        this.storedSelections.push({
                            element: highlightSpan,
                            range: newRange,
                            text: highlightSpan.textContent,
                            originalRange: originalRange
                        });
                    }
                } catch (ex) {
                    // 如果部分高亮失败，退回到整个节点高亮
                    this.highlightEntireNode(textNode, originalRange);
                }
            }
        }

        // 获取范围内的所有节点
        getNodesInRange(range) {
            const nodes = [];
            const walker = document.createTreeWalker(
                range.commonAncestorContainer,
                NodeFilter.SHOW_ALL,
                {
                    acceptNode: function (node) {
                        if (range.intersectsNode(node)) {
                            return NodeFilter.FILTER_ACCEPT;
                        }
                        return NodeFilter.FILTER_REJECT;
                    }
                }
            );

            let node;
            while (node = walker.nextNode()) {
                nodes.push(node);
            }

            return nodes;
        }

        // 检查节点是否在范围内
        isNodeInRange(node, range) {
            const nodeRange = document.createRange();

            try {
                if (node.nodeType === Node.TEXT_NODE) {
                    nodeRange.selectNodeContents(node);
                } else {
                    nodeRange.selectNode(node);
                }

                // 检查两个范围是否有交集
                return range.compareBoundaryPoints(Range.END_TO_START, nodeRange) <= 0 &&
                    range.compareBoundaryPoints(Range.START_TO_END, nodeRange) >= 0;
            } catch (e) {
                // 如果无法创建范围，尝试其他方法
                return range.intersectsNode(node);
            }
        }

        // 获取所有被选择的文本
        getSelectedText() {
            if (this.storedSelections.length === 0) {
                return '';
            }

            if (this.copyOrder === 'dom') {
                // 按照页面结构顺序复制：根据DOM中的位置排序
                return this.getSelectedTextByDomOrder();
            } else {
                // 按照选中顺序复制：使用存储的顺序
                return this.getSelectedTextBySelectionOrder();
            }
        }

        // 按照选中顺序获取文本
        getSelectedTextBySelectionOrder() {
            if (this.storedSelections.length === 0) {
                return '';
            }

            // 返回所有选择的文本内容，按照选中顺序
            return this.storedSelections.map(sel => {
                // 使用高亮元素的文本内容
                if (sel.element && sel.element.textContent !== undefined) {
                    return sel.element.textContent;
                }
                return sel.text;
            }).join('\n');
        }

        // 按照DOM结构顺序获取文本
        getSelectedTextByDomOrder() {
            if (this.storedSelections.length === 0) {
                return '';
            }

            // 获取所有高亮元素在页面中的位置，然后按DOM顺序排序
            const selectionsInDomOrder = [...this.storedSelections].sort((a, b) => {
                if (!a.element || !b.element) {
                    return 0;
                }

                // 使用compareDocumentPosition比较两个节点的相对位置
                const position = a.element.compareDocumentPosition(b.element);

                // 如果a在b前面，返回-1
                if (position & Node.DOCUMENT_POSITION_FOLLOWING) {
                    return -1;
                }
                // 如果a在b后面，返回1
                if (position & Node.DOCUMENT_POSITION_PRECEDING) {
                    return 1;
                }
                // 其他情况，保持原有顺序
                return 0;
            });

            // 返回按DOM顺序排列的文本内容
            return selectionsInDomOrder.map(sel => {
                // 使用高亮元素的文本内容
                if (sel.element && sel.element.textContent !== undefined) {
                    return sel.element.textContent;
                }
                return sel.text;
            }).join('\n');
        }

        // 检查是否是输入元素
        isInputElement(element) {
            const tagName = element.tagName.toLowerCase();
            return tagName === 'input' || tagName === 'textarea' || element.contentEditable === 'true';
        }

        // 处理来自popup的消息
        handleMessage(request, sender, sendResponse) {
            switch (request.action) {
                case 'getStatus':
                    sendResponse({
                        multiSelectEnabled: this.multiSelectEnabled,
                        areaSelectEnabled: this.areaSelectEnabled,
                        status: this.multiSelectEnabled || this.areaSelectEnabled
                    });
                    break;
                case 'toggleStatus':
                    this.multiSelectEnabled = request.multiSelectEnabled;
                    this.areaSelectEnabled = request.areaSelectEnabled;
                    sendResponse({
                        multiSelectEnabled: this.multiSelectEnabled,
                        areaSelectEnabled: this.areaSelectEnabled,
                        status: this.multiSelectEnabled || this.areaSelectEnabled
                    });
                    break;
                case 'enable':
                    this.multiSelectEnabled = true;
                    this.areaSelectEnabled = true;
                    sendResponse({
                        multiSelectEnabled: this.multiSelectEnabled,
                        areaSelectEnabled: this.areaSelectEnabled,
                        status: this.multiSelectEnabled || this.areaSelectEnabled
                    });
                    break;
                case 'disable':
                    this.multiSelectEnabled = false;
                    this.areaSelectEnabled = false;
                    sendResponse({
                        multiSelectEnabled: this.multiSelectEnabled,
                        areaSelectEnabled: this.areaSelectEnabled,
                        status: this.multiSelectEnabled || this.areaSelectEnabled
                    });
                    break;
                case 'updateStyles':
                    // 更新高亮样式
                    this.updateHighlightStyles(request.color, request.opacity);
                    sendResponse({ success: true });
                    break;
                case 'updateSettings':
                    // 更新设置
                    if (request.multiSelectEnabled !== undefined) {
                        this.multiSelectEnabled = request.multiSelectEnabled;
                        // 同时更新到存储
                        this.updateSetting('shortcuts.multiSelect.enabled', request.multiSelectEnabled);
                    }
                    if (request.areaSelectEnabled !== undefined) {
                        this.areaSelectEnabled = request.areaSelectEnabled;
                        // 同时更新到存储
                        this.updateSetting('shortcuts.areaSelect.enabled', request.areaSelectEnabled);
                    }
                    if (request.highlightColor !== undefined) {
                        this.highlightColor = request.highlightColor;
                        // 同时更新到存储
                        this.updateSetting('highlightColor', request.highlightColor);
                    }
                    if (request.highlightOpacity !== undefined) {
                        this.highlightOpacity = request.highlightOpacity;
                        // 同时更新到存储
                        this.updateSetting('highlightOpacity', request.highlightOpacity);
                    }
                    if (request.copyOrder !== undefined) {
                        this.copyOrder = request.copyOrder;
                        // 同时更新到存储
                        this.updateSetting('copyOrder', request.copyOrder);
                    }
                    sendResponse({ success: true });
                    break;
            }
        }

        // 更新高亮样式
        updateHighlightStyles(color, opacity) {
            // 定义颜色映射
            const colorMap = {
                'blue': '#007bff',
                'green': '#28a745',
                'yellow': '#ffc107',
                'purple': '#6f42c1'
            };

            // 如果传入的颜色是名称（如'blue'），则转换为十六进制值
            const hexColor = colorMap[color] || color;

            // 更新现有高亮元素的样式
            this.storedSelections.forEach(selection => {
                if (selection.element && selection.element.style) {
                    // 根据颜色格式处理
                    if (hexColor.startsWith('#')) {
                        selection.element.style.backgroundColor = `rgba(${this.hexToRgb(hexColor)}, ${opacity})`;
                    } else {
                        // 如果已经是rgb/rgba格式
                        const rgbMatch = hexColor.match(/rgb\((\d+, \d+, \d+)\)/);
                        if (rgbMatch) {
                            selection.element.style.backgroundColor = `rgba(${rgbMatch[1]}, ${opacity})`;
                        } else {
                            // 默认蓝色
                            selection.element.style.backgroundColor = `rgba(${this.hexToRgb(colorMap['blue'])}, ${opacity})`;
                        }
                    }
                }
            });
        }

        // 将十六进制颜色转换为RGB
        hexToRgb(hex) {
            // 移除 # 符号
            hex = hex.replace('#', '');

            // 解析十六进制值
            const r = parseInt(hex.substring(0, 2), 16);
            const g = parseInt(hex.substring(2, 4), 16);
            const b = parseInt(hex.substring(4, 6), 16);

            return `${r}, ${g}, ${b}`;
        }

        // 获取高亮样式
        getHighlightStyle() {
            // 如果颜色是十六进制格式，转换为rgba
            if (this.highlightColor.startsWith('#')) {
                const rgb = this.hexToRgb(this.highlightColor);
                return `rgba(${rgb}, ${this.highlightOpacity})`;
            }

            // 如果已经是rgb/rgba格式，提取rgb部分并添加透明度
            const rgbMatch = this.highlightColor.match(/rgb\((\d+, \d+, \d+)\)/);
            if (rgbMatch) {
                return `rgba(${rgbMatch[1]}, ${this.highlightOpacity})`;
            }

            // 默认返回蓝色带透明度
            return `rgba(51, 103, 209, ${this.highlightOpacity})`;
        }
        // 从存储加载设置
        loadSettingsFromStorage() {
            // 使用storage API异步加载设置
            const defaults = { multiCursorSettings: {} };

            storage.get(defaults, (result) => {
                const savedSettings = result.multiCursorSettings || {};
                console.log('Loaded settings:', savedSettings);

                // 检查是否有有效的设置数据
                if (Object.keys(savedSettings).length === 0) {
                    console.log('No settings found in storage, using defaults');
                    // 如果没有设置，使用默认值
                    this.multiSelectEnabled = true;
                    this.areaSelectEnabled = true;
                    this.highlightColor = '#007bff';
                    this.highlightOpacity = '0.3';
                    return;
                }

                if (savedSettings.shortcuts) {
                    this.multiSelectEnabled = savedSettings.shortcuts.multiSelect?.enabled !== false;
                    this.areaSelectEnabled = savedSettings.shortcuts.areaSelect?.enabled !== false;
                } else {
                    // 如果没有快捷方式设置，使用默认值
                    this.multiSelectEnabled = true;
                    this.areaSelectEnabled = true;
                }

                // 加载颜色设置
                const colorSetting = savedSettings.highlightColor || 'blue';

                // 定义颜色映射
                const colorMap = {
                    'blue': '#007bff',
                    'green': '#28a745',
                    'yellow': '#ffc107',
                    'purple': '#6f42c1'
                };

                this.highlightColor = colorMap[colorSetting] || colorMap['blue'];
                this.highlightOpacity = savedSettings.highlightOpacity || '0.3';

                // 加载复制顺序设置
                this.copyOrder = savedSettings.copyOrder || 'selection';

                console.log('Final loaded settings - Color:', this.highlightColor, 'Opacity:', this.highlightOpacity);
            });
        }

        // 更新存储中的设置
        updateSetting(key, value) {
            // 获取当前设置并更新指定值
            const defaults = { multiCursorSettings: {} };

            storage.get(defaults, (result) => {
                const savedSettings = result.multiCursorSettings || {};

                // 使用点符号来设置嵌套属性
                const keys = key.split('.');
                let current = savedSettings;

                for (let i = 0; i < keys.length - 1; i++) {
                    if (!current[keys[i]]) {
                        current[keys[i]] = {};
                    }
                    current = current[keys[i]];
                }

                current[keys[keys.length - 1]] = value;

                // 保存更新后的设置
                storage.set({ multiCursorSettings: savedSettings }, (error) => {
                    if (error) {
                        console.error('Error saving settings:', error);
                    }
                });
            });
        }
    }

    // 初始化选择管理器
    const customSelectionManager = new CustomSelectionManager();

    // 暴露到window对象，方便调试
    window.customSelectionManager = customSelectionManager;

})();