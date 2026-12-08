/**
 * Game-style spotlight tutorial (简报 → 证据篮+划词 → 关系树).
 * Coach copy: what / output / how. Never say「高亮」— spotlight UI already does that.
 */
(function () {
  const CHAPTERS = [
    {
      id: "brief",
      chapter: "01",
      title: "简报与第一步",
      blurb: "核心卡片、议题确认、选读、第一步产出。",
      startId: "brief-open-confirm",
    },
    {
      id: "basket",
      chapter: "02",
      title: "证据篮与划词取证",
      blurb: "划词取证、投入/取消、多条、回跳与管理。",
      startId: "basket-open",
    },
    {
      id: "reltree",
      chapter: "03",
      title: "关系树",
      blurb: "用笔记拉关系边，形成封闭逻辑。",
      startId: "rel-enter",
    },
  ];

  /** @type {Array<object>} */
  const STEPS = [
    // —— CH01 简报：功能是什么 / 产出什么 / 怎么用 ——
    {
      id: "brief-open-confirm",
      chapterId: "brief",
      title: "点击议题确认",
      coach:
        "核心卡片 = 某一信源的今日入口。点它进入「议题确认」：在那里决定读哪些条目、再进入行动。",
      screen: "brief",
      isolate: "sections-only",
      spot: "section-lead",
      expect: "section-click",
    },
    {
      id: "brief-select-read",
      chapterId: "brief",
      title: "至少选中两篇",
      coach:
        "议题确认页：至少勾选两篇。后面「对比两个方案」需要两篇以上才能演示对照表。",
      screen: "confirm",
      isolate: "confirm-lite",
      spot: "article-next",
      expect: "article-select-2",
    },
    {
      id: "brief-open-reader",
      chapterId: "brief",
      title: "打开阅读壳",
      coach:
        "「阅读壳」= 原文正文阅读页。已选多篇时可一次打开对照。划词取证放到下一章「证据篮」练。",
      screen: "confirm",
      isolate: "confirm-lite",
      spot: "open-many",
      expect: "open-many",
      setup: "confirm-with-selection",
    },
    {
      id: "brief-first-step",
      chapterId: "brief",
      title: "进入第一步",
      coach:
        "「第一步」= 把已选条目变成可执行产出入口。点它，进入三种产出（概念卡 / 五分钟小成果+结构化项目案 / 对照表）。",
      screen: "confirm",
      isolate: "confirm-first",
      spot: "confirm-yes",
      expect: "confirm-yes",
      setup: "confirm-with-selection",
    },
    {
      id: "brief-pick-option",
      chapterId: "brief",
      title: "三种产出任选",
      coach:
        "01 拆解核心概念 → 概念卡；02 写最小复现实验 → 五分钟小成果 + 结构化项目案；03 对比两个方案 → 对照表。任选其一，接着会看到生成的提示词。",
      screen: "options",
      isolate: "options-intro",
      spot: "options-block",
      expect: "option-pick",
      setup: "options-ready",
    },
    {
      id: "brief-see-prompt",
      chapterId: "brief",
      title: "查看产出提示词",
      coach:
        "这就是最终产出：一份可复制的提示词。概念卡 / 五分钟小成果+结构化项目案 / 对照表都会落成这段指令——复制到Agent 即可执行。看完点下方完成本章。",
      screen: "prompt",
      isolate: "prompt-view",
      spot: "prompt-box",
      expect: "prompt-ack",
      setup: "prompt-ready",
    },

    // —— CH02 证据篮 + 划词取证 ——
    {
      id: "basket-open",
      chapterId: "basket",
      title: "打开证据篮",
      coach: "证据篮 = 跨文章的笔记背包。点开关（或按 R）打开。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "basket-toggle",
      expect: "basket-open",
      setup: "basket-prep",
    },
    {
      id: "basket-probe",
      chapterId: "basket",
      title: "划词取证",
      coach:
        "点下方打开阅读壳。在正文里拖选一段文字，点「投入证据篮」。这是真实划词，不是模拟。投入成功后教学自动前进。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "tut-open-reader",
      expect: "clip-add",
      setup: "basket-open-clear",
    },
    {
      id: "basket-clip-cancel",
      chapterId: "basket",
      title: "取消一条笔记",
      coach: "投错了就点「移除」。证据篮可随时改，不是一次性提交。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "clip-remove",
      expect: "clip-remove",
      setup: "ensure-one-clip",
    },
    {
      id: "basket-clip-multi",
      chapterId: "basket",
      title: "再划一条",
      coach:
        "再开阅读壳，另选一段文字投入。篮里至少 2 条真实划词笔记后前进。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "tut-open-reader",
      expect: "clip-multi-2",
      setup: "ensure-basket-open",
    },
    {
      id: "basket-submit",
      chapterId: "basket",
      title: "确认投入",
      coach: "笔记已在篮中。点「确认投入」表示本轮取证告一段落，接着做回跳与管理。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "basket-submit",
      expect: "basket-submit",
      setup: "ensure-two-clips-open",
    },
    {
      id: "basket-jump",
      chapterId: "basket",
      title: "从篮子回跳",
      coach: "点「回跳」打开出处；阅读壳会用色块标出对应摘录。回跳后仍可继续增删改笔记。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "clip-jump",
      expect: "clip-jump",
      setup: "ensure-jumpable-clips",
    },
    {
      id: "basket-manage",
      chapterId: "basket",
      title: "管理：删除一条",
      coach: "再点「移除」练管理。删错也能再投入——篮子是可改的背包。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "clip-remove",
      expect: "clip-remove",
      setup: "ensure-two-clips",
    },

    // —— CH03 关系树 ——
    {
      id: "rel-enter",
      chapterId: "reltree",
      title: "进入关系树",
      coach: "篮里至少 2 条笔记时，可进关系树：把摘录连成「支持 / 反驳」边。",
      screen: "brief",
      isolate: "basket-stage",
      spot: "basket-reltree",
      expect: "open-reltree",
      setup: "ensure-two-clips-open",
    },
    {
      id: "rel-edge",
      chapterId: "reltree",
      title: "拉一条关系",
      coach: "从节点右侧圆点拖到另一节点，拉出一条边。完成即通关本章。",
      screen: "reltree",
      isolate: "reltree",
      spot: "rel-canvas",
      expect: "rel-edge",
      setup: "ensure-reltree",
    },
  ];

  function indexOfId(id) {
    return STEPS.findIndex((s) => s.id === id);
  }

  function stepsForChapter(chapterId) {
    return STEPS.filter((s) => s.chapterId === chapterId);
  }

  function chapterMeta(chapterId) {
    return CHAPTERS.find((c) => c.id === chapterId) || CHAPTERS[0];
  }

  window.DetroitTutorial = {
    CHAPTERS,
    STEPS,
    indexOfId,
    stepsForChapter,
    chapterMeta,
  };
})();
