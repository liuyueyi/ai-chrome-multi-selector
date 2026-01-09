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
            this.sideBarEnabled = true;  // 默认开启侧边选中区
            this.storedSelections = [];  // 使用自定义存储保存选择区域
            this.isSelecting = false;  // 是否正在选择
            this.startX = 0;  // 选择起始X坐标
            this.startY = 0;  // 选择起始Y坐标
            this.currentSelectionRect = null;  // 当前选择矩形
            this.tempContainer = null;  // 临时容器
            this.sidebarElement = null;  // 侧边栏元素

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
            // 但如果点击发生在侧边栏内，则不清空选中内容
            if (!event.ctrlKey && !(event.shiftKey && event.altKey) && !this.isClickInSidebar(event)) {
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
            // 扫描页面中的所有高亮标签并移除它们
            const allHighlights = document.querySelectorAll('.multicursor-highlight');

            allHighlights.forEach(highlight => {
                // 将高亮标签中的内容移回原文档
                const parent = highlight.parentNode;
                const content = highlight.childNodes;

                // 将子节点移回父节点
                const childNodesArray = Array.from(content);
                childNodesArray.forEach(child => {
                    parent.insertBefore(child, highlight);
                });

                // 移除高亮span
                parent.removeChild(highlight);
            });

            // 同时清空存储
            this.storedSelections = [];

            // 更新侧边栏显示
            this.updateSidebarDisplay();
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
                    // 如果跨越多个节点，按新策略处理
                    // 1. 将选中区域按节点拆分，并对每个区域使用非跨节点方案进行高亮
                    this.handleMultiNodeSelection(clonedRange, range);

                    // 2. 移除嵌套的高亮节点
                    this.removeNestedHighlights();

                    // 3. 合并相邻的高亮节点
                    this.mergeAdjacentHighlights();
                    // 更新侧边栏显示
                    this.updateSidebarDisplay();
                } else {
                    // 如果不跨越节点，正常使用span包装
                    const highlightSpan = document.createElement('span');
                    highlightSpan.className = 'multicursor-highlight';
                    highlightSpan.style.backgroundColor = this.getHighlightStyle();
                    highlightSpan.style.borderRadius = '2px';

                    // 检查选中范围内是否包含已有的高亮标签，如果有则先移除
                    const existingHighlightsInRange = this.getHighlightsInRange(clonedRange);
                    if (existingHighlightsInRange.length > 0) {
                        // 移除选中范围内的所有现有高亮标签
                        existingHighlightsInRange.forEach(highlight => {
                            this.removeHighlightElement(highlight);
                        });
                    }

                    // 将选中内容包装在高亮span中
                    try {
                        clonedRange.surroundContents(highlightSpan);

                        // 保存选择到自定义存储
                        this.addSelectionToStore({
                            element: highlightSpan,  // 保存高亮元素
                            range: clonedRange,
                            text: clonedRange.toString(),
                            originalRange: range  // 保存原始范围
                        });
                        // 更新侧边栏显示
                        this.updateSidebarDisplay();
                    } catch (e) {
                        // 如果无法包装，分割处理
                        this.handleMultiNodeSelection(clonedRange, range);

                        // 移除嵌套的高亮节点
                        this.removeNestedHighlights();

                        // 合并相邻的高亮节点
                        this.mergeAdjacentHighlights();
                        // 更新侧边栏显示
                        this.updateSidebarDisplay();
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
                    // 但要避免过度分割，尽可能保持较大段落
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

            // 找到所有连续的在选择矩形内的字符序列
            const segments = [];
            let currentStart = -1;

            while (i < endIdx) {
                try {
                    const charRange = document.createRange();
                    charRange.setStart(node, i);
                    charRange.setEnd(node, i + 1);

                    const charRect = charRange.getBoundingClientRect();

                    if (charRect.width > 0 && charRect.height > 0 &&
                        this.isCharInSelectionRect(charRect, selectionRect)) {
                        // 字符在选择矩形内
                        if (currentStart === -1) {
                            currentStart = i;  // 开始一个新的段
                        }
                    } else {
                        // 字符不在选择矩形内
                        if (currentStart !== -1) {
                            // 结束当前段
                            segments.push({ start: currentStart, end: i });
                            currentStart = -1;
                        }
                    }
                    i++;
                } catch (e) {
                    i++;
                    continue;
                }
            }

            // 处理最后一个段（如果文本以在矩形内的字符结尾）
            if (currentStart !== -1) {
                segments.push({ start: currentStart, end: endIdx });
            }

            // 高亮所有找到的段
            for (const segment of segments) {
                this.applyHighlightToRangeByIndices(node, segment.start, segment.end);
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

                // 获取范围的共同祖先容器
                const commonAncestor = range.commonAncestorContainer;

                // 如果起始和结束容器相同，无论是什么类型的节点，都不算跨越多个节点
                if (startContainer === endContainer) {
                    return false;
                }

                // 检查范围内是否包含多个独立的文本节点（属于不同的父元素）
                const walker = document.createTreeWalker(
                    commonAncestor,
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

                let textNodes = [];
                let node;
                while (node = walker.nextNode()) {
                    if (range.intersectsNode(node)) {
                        textNodes.push(node);
                    }
                }

                // 检查这些文本节点是否都来自同一个父元素
                // 如果它们都属于同一个父元素，则不算跨越多个节点
                if (textNodes.length > 1) {
                    const firstParent = textNodes[0].parentNode;
                    const allSameParent = textNodes.every(textNode => textNode.parentNode === firstParent);

                    // 如果不是所有文本节点都来自同一个父元素，则说明跨越了多个节点
                    if (!allSameParent) {
                        return true;
                    }
                }

                // 如果所有文本节点都来自同一个父元素，说明没有跨越多个节点
                return false;
            } catch (e) {
                return false;
            }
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

        // 将相邻的文本节点按父节点分组
        groupAdjacentTextNodes(textNodes, range) {
            if (textNodes.length <= 1) {
                return textNodes.map(node => [node]);
            }

            const groups = [];
            let currentGroup = [textNodes[0]];

            for (let i = 1; i < textNodes.length; i++) {
                const currentNode = textNodes[i];
                const previousNode = textNodes[i - 1];

                // 检查当前节点和前一个节点是否具有相同的父节点，且在DOM中相邻
                if (previousNode.parentNode === currentNode.parentNode &&
                    this.areNodesAdjacent(previousNode, currentNode)) {
                    // 如果相邻且父节点相同，则加入当前组
                    currentGroup.push(currentNode);
                } else {
                    // 否则开始新组
                    groups.push([...currentGroup]);
                    currentGroup = [currentNode];
                }
            }

            // 添加最后一组
            if (currentGroup.length > 0) {
                groups.push(currentGroup);
            }

            return groups;
        }

        // 检查两个节点是否在DOM中相邻
        areNodesAdjacent(node1, node2) {
            // 确保两个节点有相同的父节点
            if (node1.parentNode !== node2.parentNode) {
                return false;
            }

            // 检查是否相邻（node2紧跟在node1后面）
            let sibling = node1.nextSibling;
            while (sibling) {
                if (sibling === node2) {
                    return true;
                }
                if (sibling.nodeType !== Node.COMMENT_NODE && sibling.nodeType !== Node.TEXT_NODE && sibling.textContent.trim() === '') {
                    // 跳过空的元素节点
                    sibling = sibling.nextSibling;
                    continue;
                }
                break;
            }

            return false;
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
                this.addSelectionToStore({
                    element: highlightSpan,
                    range: range,
                    text: range.toString(),
                    originalRange: originalRange
                });

                // 更新侧边栏显示
                this.updateSidebarDisplay();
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
                    this.addSelectionToStore({
                        element: highlightSpan,
                        range: newRange,
                        text: highlightSpan.textContent,
                        originalRange: originalRange
                    });

                    // 更新侧边栏显示
                    this.updateSidebarDisplay();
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
                this.addSelectionToStore({
                    element: highlightSpan,
                    range: range,
                    text: range.toString(),
                    originalRange: originalRange
                });

                // 更新侧边栏显示
                this.updateSidebarDisplay();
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
                        this.addSelectionToStore({
                            element: highlightSpan,
                            range: newRange,
                            text: highlightSpan.textContent,
                            originalRange: originalRange
                        });

                        // 更新侧边栏显示
                        this.updateSidebarDisplay();
                    }
                } catch (ex) {
                    // 如果部分高亮失败，退回到整个节点高亮
                    this.highlightEntireNode(textNode, originalRange);
                }
            }
        }







        // 处理跨多节点的选择
        handleMultiNodeSelection(selectionRange, originalRange) {
            // 获取范围内的所有文本节点
            const textNodes = this.getTextNodesInRange(selectionRange);

            // 对每个文本节点进行处理
            textNodes.forEach(textNode => {
                // 检查文本节点是否在选择范围内
                if (selectionRange.intersectsNode(textNode)) {
                    // 对单个文本节点进行高亮处理
                    this.highlightIntersection(textNode, selectionRange, originalRange);
                }
            });
        }

        // 移除嵌套的高亮节点
        removeNestedHighlights() {
            // 获取页面上所有的高亮节点
            const allHighlights = document.querySelectorAll('.multicursor-highlight');

            // 存储需要移除的嵌套节点
            const nestedHighlights = [];

            // 遍历每个高亮节点，检查是否被其他高亮节点包含
            allHighlights.forEach(highlight => {
                let parentNode = highlight.parentNode;
                while (parentNode) {
                    if (parentNode.classList && parentNode.classList.contains('multicursor-highlight')) {
                        // 发现嵌套，将内部的高亮节点标记为需要移除
                        nestedHighlights.push(highlight);
                        break;
                    }
                    parentNode = parentNode.parentNode;
                }
            });

            // 移除所有嵌套的高亮节点，保留其内容
            nestedHighlights.forEach(highlight => {
                // 提取高亮节点的内容
                const content = document.createTextNode(highlight.textContent);
                highlight.parentNode.replaceChild(content, highlight);

                // 从存储中移除这个选择
                const index = this.storedSelections.findIndex(sel => sel.element === highlight);
                if (index !== -1) {
                    this.storedSelections.splice(index, 1);
                }
            });
        }

        // 合并相邻的高亮节点
        mergeAdjacentHighlights() {
            // 获取页面上所有的高亮节点
            const allHighlights = Array.from(document.querySelectorAll('.multicursor-highlight'));

            // 按照DOM顺序对高亮节点进行排序
            allHighlights.sort((a, b) => {
                const position = a.compareDocumentPosition(b);

                if (position & Node.DOCUMENT_POSITION_FOLLOWING) {
                    // a在b之前
                    return -1;
                } else if (position & Node.DOCUMENT_POSITION_PRECEDING) {
                    // a在b之后
                    return 1;
                } else {
                    // 节点相同或无法比较
                    return 0;
                }
            });

            // 标记需要合并的节点
            const highlightsToMerge = [];

            // 重新实现相邻节点合并逻辑，支持多个连续相邻节点
            let i = 0;
            while (i < allHighlights.length) {
                let current = allHighlights[i];
                let sequence = [current]; // 当前连续序列

                // 查找从当前节点开始的连续相邻节点序列
                while (i < allHighlights.length - 1) {
                    const next = allHighlights[i + 1];

                    // 检查两个高亮节点是否相邻（有相同的父节点且中间没有其他内容）
                    if (current.parentNode === next.parentNode) {
                        // 检查两个节点之间是否还有其他节点
                        let isTrulyAdjacent = true;
                        let sibling = current.nextSibling;
                        while (sibling && sibling !== next) {
                            // 如果中间有任何有意义的节点（元素节点或非空白文本节点），都不算相邻
                            if (sibling.nodeType === Node.ELEMENT_NODE ||
                                (sibling.nodeType === Node.TEXT_NODE && sibling.nodeValue.trim() !== '')) {
                                isTrulyAdjacent = false;
                                break;
                            }
                            sibling = sibling.nextSibling;
                        }

                        if (isTrulyAdjacent) {
                            // 相邻，加入序列
                            sequence.push(next);
                            current = next; // 更新当前节点
                            i++; // 移动到下一个节点
                        } else {
                            break; // 不相邻，结束当前序列
                        }
                    } else {
                        break; // 不相邻，结束当前序列
                    }
                }

                // 如果序列中有多个节点，需要合并
                if (sequence.length > 1) {
                    highlightsToMerge.push(sequence);
                }

                i++; // 移动到下一个未处理的节点
            }

            console.log('Highlights to merge:', highlightsToMerge);

            // 执行合并操作
            highlightsToMerge.forEach(sequence => {
                // 合并序列中所有节点的文本内容
                const combinedText = sequence.map(node => node.textContent).join('');

                // 创建新的高亮节点
                const mergedHighlight = document.createElement('span');
                mergedHighlight.className = 'multicursor-highlight';
                mergedHighlight.style.backgroundColor = this.getHighlightStyle();
                mergedHighlight.style.borderRadius = '2px';
                mergedHighlight.textContent = combinedText;

                // 替换序列中的所有节点
                const firstNode = sequence[0];
                firstNode.parentNode.insertBefore(mergedHighlight, firstNode);

                // 移除序列中的所有原始节点
                sequence.forEach(node => {
                    node.parentNode.removeChild(node);
                });

                // 更新存储中的选择信息
                // 收集序列中所有节点在存储中的索引
                const indicesInStorage = [];
                sequence.forEach(node => {
                    const index = this.storedSelections.findIndex(sel => sel.element === node);
                    if (index !== -1) {
                        indicesInStorage.push(index);
                    }
                });

                if (indicesInStorage.length > 0) {
                    // 按降序排序索引，从后往前删除，避免索引变化问题
                    indicesInStorage.sort((a, b) => b - a);

                    // 删除除了第一个以外的所有记录
                    for (let j = 1; j < indicesInStorage.length; j++) {
                        this.storedSelections.splice(indicesInStorage[j], 1);
                    }

                    // 更新第一个记录的元素和文本
                    const firstIndex = indicesInStorage[0];
                    if (firstIndex !== -1 && this.storedSelections[firstIndex]) {
                        this.storedSelections[firstIndex].element = mergedHighlight;
                        this.storedSelections[firstIndex].text = combinedText;
                    }
                }
            });
        }

        // 添加选中项并更新侧边栏
        addSelectionToStore(selection) {
            // 检查是否已存在相同的选择
            const existingIndex = this.storedSelections.findIndex(sel =>
                sel.range && selection.range &&
                sel.range.toString() === selection.range.toString()
            );

            if (existingIndex !== -1) {
                // 如果已存在，则移除它（切换选中状态）
                const removedSelection = this.storedSelections.splice(existingIndex, 1)[0];
                // 如果存在高亮元素，恢复原始文本
                if (removedSelection.element && removedSelection.element.parentNode) {
                    try {
                        // 获取原始文本内容
                        const originalText = removedSelection.text || removedSelection.element.textContent;
                        const textNode = document.createTextNode(originalText);
                        removedSelection.element.parentNode.replaceChild(textNode, removedSelection.element);
                    } catch (e) {
                        console.warn('Failed to restore original text when toggling selection:', e);
                        // 如果恢复失败，至少移除高亮元素
                        if (removedSelection.element.parentNode) {
                            removedSelection.element.parentNode.removeChild(removedSelection.element);
                        }
                    }
                }
                return false; // 表示移除了一个选择
            } else {
                // 添加新的选择
                this.storedSelections.push(selection);
                return true; // 表示添加了一个选择
            }
        }

        // 更新侧边栏显示
        updateSidebarDisplay() {
            if (this.sideBarEnabled) {
                // 检查页面中是否存在高亮标签，而不是依赖storedSelections长度
                const hasHighlights = document.querySelectorAll('.multicursor-highlight').length > 0;
                if (hasHighlights) {
                    this.createSidebar();
                } else {
                    this.removeSidebar();
                }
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

        // 创建侧边栏
        createSidebar() {
            if (!this.sideBarEnabled || !this.storedSelections || this.storedSelections.length === 0) {
                return;
            }

            // 如果侧边栏已存在，先移除
            this.removeSidebar();

            // 创建侧边栏容器
            this.sidebarElement = document.createElement('div');
            this.sidebarElement.id = 'multicursor-sidebar';
            this.sidebarElement.style.cssText = `
                position: fixed;
                top: 0;
                right: 0;
                width: 300px;
                height: 100vh;
                background: rgba(255, 255, 255, 0.95);
                border-left: 1px solid #ddd;
                box-shadow: -2px 0 10px rgba(0, 0, 0, 0.1);
                z-index: 2147483647;
                overflow-y: auto;
                padding: 10px;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                font-size: 14px;
                backdrop-filter: blur(10px);
            `;

            // 创建标题
            const title = document.createElement('div');
            title.textContent = '选中内容列表';
            title.style.cssText = `
                font-weight: bold;
                margin-bottom: 15px;
                padding-bottom: 10px;
                border-bottom: 1px solid #eee;
                font-size: 16px;
                color: #333;
            `;
            this.sidebarElement.appendChild(title);

            // 添加关闭按钮
            const closeBtn = document.createElement('button');
            closeBtn.innerHTML = '&times;';
            closeBtn.style.cssText = `
                position: absolute;
                top: 10px;
                right: 10px;
                background: none;
                border: none;
                font-size: 20px;
                cursor: pointer;
                color: #999;
            `;
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                e.preventDefault();
                this.removeSidebar();
            };
            this.sidebarElement.appendChild(closeBtn);

            // 添加选中内容列表
            this.updateSidebarContent();

            // 添加到页面
            document.body.appendChild(this.sidebarElement);
        }

        // 更新侧边栏内容
        updateSidebarContent() {
            if (!this.sidebarElement) {
                return;
            }

            // 清空现有内容（保留标题和关闭按钮）
            const children = Array.from(this.sidebarElement.children);
            for (let i = 2; i < children.length; i++) {  // 保留标题和关闭按钮
                this.sidebarElement.removeChild(children[i]);
            }

            // 获取页面中的所有高亮标签，而不是使用storedSelections
            const allHighlights = document.querySelectorAll('.multicursor-highlight');
            console.log('All Highlights:', allHighlights);

            // 添加每个高亮内容项
            allHighlights.forEach((highlight, index) => {
                // 获取高亮标签的文本内容
                const textContent = highlight.textContent || '';

                // 如果高亮标签内容为空，则自动移除这个高亮
                if (!textContent.trim()) {
                    this.removeHighlightElement(highlight);
                    return; // 跳过这个高亮的显示
                }

                const item = document.createElement('div');
                item.className = 'sidebar-selection-item';
                item.style.cssText = `
                    border: 1px solid #e0e0e0;
                    border-radius: 4px;
                    margin-bottom: 10px;
                    padding: 10px;
                    background: #fafafa;
                    position: relative;
                `;

                // 创建内容预览
                const contentPreview = document.createElement('div');
                contentPreview.style.cssText = `
                    margin-bottom: 8px;
                    font-size: 13px;
                    line-height: 1.4;
                    max-height: 120px;
                    overflow: hidden;
                `;

                contentPreview.textContent = textContent.substring(0, 100) + (textContent.length > 100 ? '...' : '');
                item.appendChild(contentPreview);

                // 创建操作按钮
                const buttonContainer = document.createElement('div');
                buttonContainer.style.cssText = `
                    display: flex;
                    justify-content: flex-end;
                    gap: 5px;
                `;

                // 删除按钮
                const deleteBtn = document.createElement('button');
                deleteBtn.textContent = '删除';
                deleteBtn.style.cssText = `
                    background: #ff4757;
                    color: white;
                    border: none;
                    border-radius: 3px;
                    padding: 4px 8px;
                    font-size: 11px;
                    cursor: pointer;
                `;
                deleteBtn.onclick = (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    this.removeHighlightElement(highlight);  // 传递实际的高亮元素
                    this.updateSidebarContent();

                    // 如果没有更多高亮标签，隐藏侧边栏
                    const remainingHighlights = document.querySelectorAll('.multicursor-highlight').length;
                    if (remainingHighlights === 0) {
                        this.removeSidebar();
                    }
                };
                buttonContainer.appendChild(deleteBtn);

                item.appendChild(buttonContainer);
                this.sidebarElement.appendChild(item);
            });
        }

        // 获取指定范围内的高亮标签
        getHighlightsInRange(range) {
            const highlightsInRange = [];

            // 获取范围的起始和结束容器及偏移量
            const startContainer = range.startContainer;
            const endContainer = range.endContainer;
            const startOffset = range.startOffset;
            const endOffset = range.endOffset;

            // 使用TreeWalker来查找范围内的高亮标签
            const walker = document.createTreeWalker(
                document.body,
                NodeFilter.SHOW_ELEMENT,
                {
                    acceptNode: function (node) {
                        // 检查是否为高亮标签
                        if (node.classList && node.classList.contains('multicursor-highlight')) {
                            // 检查该节点是否在给定范围内
                            const nodeRange = document.createRange();
                            nodeRange.selectNode(node);

                            // 检查节点范围是否与给定范围相交
                            const intersects = this.rangesIntersect(range, nodeRange);
                            nodeRange.detach();

                            if (intersects) {
                                return NodeFilter.FILTER_ACCEPT;
                            }
                        }
                        return NodeFilter.FILTER_SKIP;
                    }.bind(this)
                }
            );

            let node;
            while (node = walker.nextNode()) {
                highlightsInRange.push(node);
            }

            return highlightsInRange;
        }

        // 检查两个范围是否相交
        rangesIntersect(range1, range2) {
            try {
                // 简单方法：检查两个范围的边界点
                // 如果range2的起点在range1内，或range2的终点在range1内，或range1的起点在range2内，或range1的终点在range2内，则相交
                let startInRange1 = false;
                let endInRange1 = false;
                let startInRange2 = false;
                let endInRange2 = false;

                try {
                    startInRange1 = range1.compareBoundaryPoints(Range.START_TO_START, range2) <= 0 &&
                        range1.compareBoundaryPoints(Range.END_TO_START, range2) >= 0;
                } catch (e) { }

                try {
                    endInRange1 = range1.compareBoundaryPoints(Range.START_TO_END, range2) <= 0 &&
                        range1.compareBoundaryPoints(Range.END_TO_END, range2) >= 0;
                } catch (e) { }

                try {
                    startInRange2 = range2.compareBoundaryPoints(Range.START_TO_START, range1) <= 0 &&
                        range2.compareBoundaryPoints(Range.END_TO_START, range1) >= 0;
                } catch (e) { }

                try {
                    endInRange2 = range2.compareBoundaryPoints(Range.START_TO_END, range1) <= 0 &&
                        range2.compareBoundaryPoints(Range.END_TO_END, range1) >= 0;
                } catch (e) { }

                return startInRange1 || endInRange1 || startInRange2 || endInRange2;
            } catch (e) {
                // 如果比较出错，保守地认为不相交
                return false;
            }
        }

        // 移除指定的高亮元素
        removeHighlightElement(highlightElement) {
            if (highlightElement && highlightElement.parentNode) {
                try {
                    // 获取高亮元素的文本内容
                    const textContent = highlightElement.textContent;
                    // 创建文本节点
                    const textNode = document.createTextNode(textContent);
                    // 用文本节点替换高亮元素
                    highlightElement.parentNode.replaceChild(textNode, highlightElement);
                } catch (e) {
                    console.warn('Failed to restore original text:', e);
                    // 如果恢复失败，至少移除高亮元素
                    if (highlightElement.parentNode) {
                        highlightElement.parentNode.removeChild(highlightElement);
                    }
                }

                // 同时从storedSelections中移除对应的项
                const elementIndex = this.storedSelections.findIndex(sel => sel.element === highlightElement);
                if (elementIndex !== -1) {
                    this.storedSelections.splice(elementIndex, 1);
                }

                // 更新侧边栏显示
                this.updateSidebarDisplay();
            }
        }

        // 移除选中项（保留此方法以维持向后兼容）
        removeSelection(index) {
            if (index >= 0 && index < this.storedSelections.length) {
                const removedSelection = this.storedSelections.splice(index, 1)[0];

                // 如果存在高亮元素，恢复原始文本
                if (removedSelection.element && removedSelection.element.parentNode) {
                    try {
                        // 获取原始文本内容
                        const originalText = removedSelection.text || removedSelection.element.textContent;
                        const textNode = document.createTextNode(originalText);
                        removedSelection.element.parentNode.replaceChild(textNode, removedSelection.element);
                    } catch (e) {
                        console.warn('Failed to restore original text:', e);
                        // 如果恢复失败，至少移除高亮元素
                        if (removedSelection.element.parentNode) {
                            removedSelection.element.parentNode.removeChild(removedSelection.element);
                        }
                    }
                }

                // 更新侧边栏显示
                this.updateSidebarDisplay();
            }
        }

        // 移除侧边栏
        removeSidebar() {
            if (this.sidebarElement && this.sidebarElement.parentNode) {
                this.sidebarElement.parentNode.removeChild(this.sidebarElement);
                this.sidebarElement = null;
            }
        }

        // 切换侧边栏显示
        toggleSidebar() {
            if (this.sidebarElement) {
                this.removeSidebar();
            } else {
                this.createSidebar();
            }
        }

        // 检查是否是输入元素
        isInputElement(element) {
            const tagName = element.tagName.toLowerCase();
            return tagName === 'input' || tagName === 'textarea' || element.contentEditable === 'true';
        }

        // 检查点击是否在侧边栏内
        isClickInSidebar(event) {
            if (!this.sidebarElement) {
                return false;
            }

            // 检查点击目标是否在侧边栏内
            return this.sidebarElement.contains(event.target) ||
                event.target === this.sidebarElement;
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
                    if (request.sideBarEnabled !== undefined) {
                        this.sideBarEnabled = request.sideBarEnabled;
                        // 同时更新到存储
                        this.updateSetting('sideBarEnabled', request.sideBarEnabled);
                        // 根据设置显示或隐藏侧边栏
                        const hasHighlights = document.querySelectorAll('.multicursor-highlight').length > 0;
                        if (this.sideBarEnabled && hasHighlights) {
                            this.createSidebar();
                        } else {
                            this.removeSidebar();
                        }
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

                // 加载侧边栏设置
                this.sideBarEnabled = savedSettings.sideBarEnabled !== false;  // 默认为true

                // 如果侧边栏已启用且有选中项，创建侧边栏
                const hasHighlights = document.querySelectorAll('.multicursor-highlight').length > 0;
                if (this.sideBarEnabled && hasHighlights) {
                    this.createSidebar();
                }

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