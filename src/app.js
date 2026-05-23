// ============================================================
// 番茄钟 - 完整应用逻辑
// ============================================================

// ============================================================
// STORAGE - localStorage 封装
// ============================================================
const Storage = {
  _key: 'pomodoro_data',

  _defaults() {
    return {
      settings: { focus: 25, shortBreak: 5, longBreak: 15, autoStart: false, notifications: true, whiteNoise: 'off', alarmVolume: 70, theme: 'dark' },
      tasks: [],
      sessions: []
    };
  },

  load() {
    try {
      const raw = localStorage.getItem(this._key);
      if (!raw) return this._defaults();
      const data = JSON.parse(raw);
      // 合并默认值，保证新字段不缺失
      const def = this._defaults();
      data.settings = { ...def.settings, ...data.settings };
      data.tasks = data.tasks || [];
      data.sessions = data.sessions || [];
      return data;
    } catch {
      return this._defaults();
    }
  },

  save(data) {
    localStorage.setItem(this._key, JSON.stringify(data));
  }
};

// ============================================================
// WHITE NOISE GENERATOR (Web Audio API)
// ============================================================
class WhiteNoiseGenerator {
  constructor() {
    this.ctx = null;
    this.running = false;
    this.type = 'off';
    this.nodes = [];       // 所有创建的音源和处理节点
    this._gainNode = null; // 主音量控制
  }

  _ensureContext() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    if (!this._gainNode) {
      this._gainNode = this.ctx.createGain();
      this._gainNode.gain.value = 0.25; // 默认音量
      this._gainNode.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  _createNoiseBuffer(durationSec = 4) {
    const ctx = this._ensureContext();
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * durationSec;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  _createNoiseSource() {
    const ctx = this._ensureContext();
    const buffer = this._createNoiseBuffer();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    this.nodes.push(source);
    return source;
  }

  _cleanupNodes() {
    for (const node of this.nodes) {
      try { node.stop(); } catch {}
      try { node.disconnect(); } catch {}
    }
    this.nodes = [];
  }

  // --- Rain: 宽频噪声 + 低频调制模拟雨势变化 ---
  _startRain() {
    const ctx = this._ensureContext();
    const now = ctx.currentTime;

    // 背景雨声：白噪声 → 带通滤波器 (强调中高频)
    const bgSource = this._createNoiseSource();
    const bgFilter = ctx.createBiquadFilter();
    bgFilter.type = 'bandpass';
    bgFilter.frequency.value = 2500;
    bgFilter.Q.value = 0.8;

    // 低频振荡器调节雨声音量，模拟雨势起伏
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.08; // 非常慢的波动
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.3;
    const bgGain = ctx.createGain();
    bgGain.gain.value = 0.5;

    lfo.connect(lfoGain);
    lfoGain.gain.value = 0.15;
    lfoGain.connect(bgGain.gain);
    bgSource.connect(bgFilter);
    bgFilter.connect(bgGain);
    bgGain.connect(this._gainNode);
    lfo.start(now);
    bgSource.start(now);
    this.nodes.push(lfo);

    // 雨滴声层：高频噪声短脉冲
    this._rainDropInterval = setInterval(() => {
      if (!this.running || this.type !== 'rain') return;
      const dropSource = this._createNoiseSource();
      dropSource.buffer = this._createNoiseBuffer(0.08); // 短buffer
      const dropFilter = ctx.createBiquadFilter();
      dropFilter.type = 'highpass';
      dropFilter.frequency.value = 4000 + Math.random() * 3000;
      const dropGain = ctx.createGain();
      dropGain.gain.setValueAtTime(0, ctx.currentTime);
      dropGain.gain.linearRampToValueAtTime(0.12 * Math.random() + 0.03, ctx.currentTime + 0.005);
      dropGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
      dropSource.connect(dropFilter);
      dropFilter.connect(dropGain);
      dropGain.connect(this._gainNode);
      dropSource.start(ctx.currentTime);
      dropSource.stop(ctx.currentTime + 0.1);
      this.nodes.push(dropSource);
    }, 150 + Math.random() * 200); // 随机间隔的雨滴
  }

  // --- Cafe: 低频背景 + 多频段人声模拟 ---
  _startCafe() {
    const ctx = this._ensureContext();
    const now = ctx.currentTime;

    // 底层背景噪音（模拟室内环境）
    const roomSource = this._createNoiseSource();
    const roomFilter = ctx.createBiquadFilter();
    roomFilter.type = 'lowpass';
    roomFilter.frequency.value = 600;
    const roomGain = ctx.createGain();
    roomGain.gain.value = 0.35;
    roomSource.connect(roomFilter);
    roomFilter.connect(roomGain);
    roomGain.connect(this._gainNode);
    roomSource.start(now);

    // 多层"人声"模拟：用带通滤波器在不同频率产生共鸣
    const voiceBands = [
      { freq: 250, q: 2.5, gain: 0.18 },
      { freq: 500, q: 3.0, gain: 0.12 },
      { freq: 800, q: 4.0, gain: 0.08 },
      { freq: 1200, q: 5.0, gain: 0.05 }
    ];

    for (const band of voiceBands) {
      const vSource = this._createNoiseSource();
      const vFilter = ctx.createBiquadFilter();
      vFilter.type = 'bandpass';
      vFilter.frequency.value = band.freq;
      vFilter.Q.value = band.q;
      const vGain = ctx.createGain();
      vGain.gain.value = band.gain;

      vSource.connect(vFilter);
      vFilter.connect(vGain);
      vGain.connect(this._gainNode);
      vSource.start(now);
    }

    // 随机的人声起伏（模拟对话）
    this._cafeChatterInterval = setInterval(() => {
      if (!this.running || this.type !== 'cafe') return;
      // 随机选一个频段短暂提升音量
      const idx = Math.floor(Math.random() * voiceBands.length);
      const band = voiceBands[idx];
      const burst = ctx.createOscillator();
      burst.type = 'sine';
      burst.frequency.value = 0.3 + Math.random() * 0.5;
      const burstGain = ctx.createGain();
      burstGain.gain.value = band.gain * 0.4;
      burst.connect(burstGain);
      burstGain.connect(this._gainNode);
      burst.start(ctx.currentTime);
      burst.stop(ctx.currentTime + 0.6 + Math.random() * 1.5);
      this.nodes.push(burst);
    }, 2000 + Math.random() * 3000);
  }

  // --- Fireplace: 低频轰鸣 + 随机噼啪爆裂 ---
  _startFire() {
    const ctx = this._ensureContext();
    const now = ctx.currentTime;

    // 深层低频燃烧声
    const rumbleSource = this._createNoiseSource();
    const rumbleFilter1 = ctx.createBiquadFilter();
    rumbleFilter1.type = 'lowpass';
    rumbleFilter1.frequency.value = 180;
    const rumbleFilter2 = ctx.createBiquadFilter();
    rumbleFilter2.type = 'lowpass';
    rumbleFilter2.frequency.value = 90;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.4;
    rumbleSource.connect(rumbleFilter1);
    rumbleFilter1.connect(rumbleFilter2);
    rumbleFilter2.connect(rumbleGain);
    rumbleGain.connect(this._gainNode);
    rumbleSource.start(now);

    // 低频振荡模拟火焰摇曳
    const flameLFO = ctx.createOscillator();
    flameLFO.type = 'triangle';
    flameLFO.frequency.value = 0.5;
    const flameLFOGain = ctx.createGain();
    flameLFOGain.gain.value = 0.08;
    flameLFO.connect(flameLFOGain);
    flameLFOGain.connect(rumbleGain.gain);
    flameLFO.start(now);
    this.nodes.push(flameLFO);

    // 噼啪声：随机短促高频脉冲
    this._fireCrackleInterval = setInterval(() => {
      if (!this.running || this.type !== 'fire') return;

      const crackleCount = 1 + Math.floor(Math.random() * 4);
      for (let i = 0; i < crackleCount; i++) {
        const crackleSource = this._createNoiseSource();
        crackleSource.buffer = this._createNoiseBuffer(0.03 + Math.random() * 0.06);
        const crackleFilter = ctx.createBiquadFilter();
        crackleFilter.type = 'highpass';
        crackleFilter.frequency.value = 2000 + Math.random() * 4000;
        const crackleGain = ctx.createGain();
        const t = ctx.currentTime + i * 0.03;
        crackleGain.gain.setValueAtTime(0, t);
        crackleGain.gain.linearRampToValueAtTime(0.25 + Math.random() * 0.35, t + 0.003);
        crackleGain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        crackleSource.connect(crackleFilter);
        crackleFilter.connect(crackleGain);
        crackleGain.connect(this._gainNode);
        crackleSource.start(t);
        crackleSource.stop(t + 0.08);
        this.nodes.push(crackleSource);
      }
    }, 400 + Math.random() * 800);
  }

  // --- 公共接口 ---
  start(type) {
    if (type === this.type && this.running) return;
    this.stop();

    if (type === 'off') return;

    this.type = type;
    this.running = true;
    this._ensureContext();

    switch (type) {
      case 'rain': this._startRain(); break;
      case 'cafe': this._startCafe(); break;
      case 'fire': this._startFire(); break;
    }
  }

  stop() {
    this.running = false;
    this.type = 'off';
    if (this._rainDropInterval) { clearInterval(this._rainDropInterval); this._rainDropInterval = null; }
    if (this._cafeChatterInterval) { clearInterval(this._cafeChatterInterval); this._cafeChatterInterval = null; }
    if (this._fireCrackleInterval) { clearInterval(this._fireCrackleInterval); this._fireCrackleInterval = null; }
    this._cleanupNodes();
  }

  setVolume(val) {
    if (this._gainNode) {
      this._gainNode.gain.value = val * 0.5;
    }
  }
}

// ============================================================
// SOUND EFFECTS - 提示音
// ============================================================
const SoundEffects = {
  _ctx: null,
  _volume: 0.7,

  _ensureContext() {
    if (!this._ctx) {
      this._ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this._ctx.state === 'suspended') {
      this._ctx.resume();
    }
    return this._ctx;
  },

  setVolume(v) { this._volume = v; },

  // 三连提示音（番茄结束）
  playAlarm() {
    const ctx = this._ensureContext();
    const now = ctx.currentTime;
    const notes = [880, 1100, 1320]; // A5, C#6, E6

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const startTime = now + i * 0.18;
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(this._volume * 0.5, startTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + 0.4);
    });
  },

  // 单声提示音（休息结束）
  playChime() {
    const ctx = this._ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(this._volume * 0.4, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.65);
  },

  // 按钮点击音
  playClick() {
    const ctx = this._ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 600;
    gain.gain.setValueAtTime(this._volume * 0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }
};

// ============================================================
// TIMER - 计时器状态机
// ============================================================
const Timer = {
  _interval: null,
  _remaining: 0,
  _total: 0,
  _mode: 'focus',       // 'focus' | 'shortBreak' | 'longBreak'
  _running: false,
  _paused: false,
  _sessionIndex: 0,     // 当前是第几个番茄 (0-based)
  _currentTaskId: null,

  init() {
    this._mode = 'focus';
    this._running = false;
    this._paused = false;
    this._sessionIndex = 0;
    this._readSettings();
    this._updateUI();
  },

  _readSettings() {
    const s = App.data.settings;
    this._durations = {
      focus: s.focus * 60,
      shortBreak: s.shortBreak * 60,
      longBreak: s.longBreak * 60
    };
    if (!this._paused && !this._running) {
      this._remaining = this._durations[this._mode];
      this._total = this._remaining;
    }
  },

  start() {
    if (this._running && !this._paused) {
      // 正在运行 → 暂停
      this._paused = true;
      this._stopInterval();
      SoundEffects.playClick();
      this._updateUI();
      return;
    }

    if (this._paused) {
      // 暂停中 → 继续
      this._paused = false;
      SoundEffects.playClick();
    } else {
      // 首次开始
      this._remaining = this._durations[this._mode];
      this._total = this._remaining;
      this._paused = false;
      SoundEffects.playClick();
    }

    this._running = true;
    this._startInterval();
    this._updateUI();
  },

  skip() {
    SoundEffects.playClick();
    this._stopInterval();
    this._running = false;
    this._paused = false;
    this._finishPhase();
  },

  _startInterval() {
    this._stopInterval();
    this._interval = setInterval(() => this._tick(), 1000);
  },

  _stopInterval() {
    if (this._interval) {
      clearInterval(this._interval);
      this._interval = null;
    }
  },

  _tick() {
    this._remaining--;
    if (this._remaining <= 0) {
      this._finishPhase();
    }
    this._updateUI();
  },

  _finishPhase() {
    this._stopInterval();
    const completedMode = this._mode;

    // 记录完成的番茄
    if (completedMode === 'focus') {
      App.addSession('focus', this._total - this._remaining);
      App.updateStats();
      SoundEffects.playAlarm();
      if (App.data.settings.notifications) {
        this._notify('🍅 番茄完成！', '专注时间结束，休息一下吧~');
      }
    } else {
      SoundEffects.playChime();
      if (App.data.settings.notifications) {
        this._notify('⏰ 休息结束', '准备好开始新的番茄了吗？');
      }
    }

    // 状态切换逻辑
    if (completedMode === 'focus') {
      this._sessionIndex++;
      if (this._sessionIndex % 4 === 0) {
        this._mode = 'longBreak';
      } else {
        this._mode = 'shortBreak';
      }
    } else {
      this._mode = 'focus';
    }

    this._readSettings();
    this._running = false;
    this._paused = false;

    // 自动开始
    if (App.data.settings.autoStart) {
      setTimeout(() => {
        if (!this._running) {
          this.start();
        }
      }, 800);
    }

    this._updateUI();
    UI.updateModeTabs();
  },

  _notify(title, body) {
    if (window.electronAPI) {
      window.electronAPI.sendNotification(title, body);
    } else if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  },

  switchMode(mode) {
    if (this._mode === mode) return;
    this._stopInterval();
    this._mode = mode;
    this._running = false;
    this._paused = false;
    this._remaining = this._durations[mode];
    this._total = this._remaining;
    this._updateUI();
  },

  _updateUI() {
    const mins = Math.floor(this._remaining / 60);
    const secs = this._remaining % 60;
    const text = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    document.getElementById('timerText').textContent = text;
    document.getElementById('timerText').className = 'timer-text' + (this._paused ? ' paused' : '');

    const modeLabel = document.getElementById('modeLabel');
    const modeNames = { focus: '专注', shortBreak: '短休', longBreak: '长休' };
    modeLabel.textContent = modeNames[this._mode];
    modeLabel.className = 'mode-label' + (this._mode !== 'focus' ? ' break-label' : '');

    // 进度环
    const circle = document.getElementById('progressCircle');
    const circumference = 552.92; // 2 * π * 88
    const progress = this._total > 0 ? this._remaining / this._total : 1;
    circle.style.strokeDashoffset = circumference * (1 - progress);
    circle.className = 'progress-ring-fill' + (this._mode !== 'focus' ? ' break' : '');

    // Session count
    document.getElementById('sessionCount').textContent = `第 ${this._sessionIndex + 1} 个番茄`;

    // Button state
    const btn = document.getElementById('btnStart');
    if (this._running && !this._paused) {
      btn.innerHTML = '<span class="btn-icon">⏸</span> 暂停';
      btn.classList.add('running');
    } else if (this._paused) {
      btn.innerHTML = '<span class="btn-icon">▶</span> 继续';
      btn.classList.remove('running');
    } else {
      btn.innerHTML = '<span class="btn-icon">▶</span> 开始';
      btn.classList.remove('running');
    }
  },

  get isRunning() { return this._running && !this._paused; },
  get mode() { return this._mode; },
  get currentTaskId() { return this._currentTaskId; },
  set currentTaskId(id) { this._currentTaskId = id; }
};

// ============================================================
// UI CONTROLLER
// ============================================================
const UI = {
  init() {
    // 模式切换
    document.querySelectorAll('.mode-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const mode = tab.dataset.mode;
        Timer.switchMode(mode);
        this.updateModeTabs();
      });
    });

    // 控制按钮
    document.getElementById('btnStart').addEventListener('click', () => Timer.start());
    document.getElementById('btnSkip').addEventListener('click', () => Timer.skip());

    // 面板切换
    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const panel = tab.dataset.panel;
        document.querySelectorAll('.panel-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.panel-content').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('panel-' + panel).classList.add('active');
        if (panel === 'stats') App.updateStats();
        if (panel === 'settings') this._loadSettings();
      });
    });

    // 任务
    document.getElementById('btnAddTask').addEventListener('click', () => this._addTask());
    document.getElementById('taskInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this._addTask();
    });

    // 设置监听
    const settingIds = ['setFocus', 'setShortBreak', 'setLongBreak', 'setAutoStart', 'setNotifications', 'setWhiteNoise', 'setAlarmVolume', 'setTheme'];
    settingIds.forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('change', () => { this._saveSettings(); if (id === 'setTheme') App.applyTheme(); });
      if (el.type === 'range') {
        el.addEventListener('input', () => this._saveSettings());
      }
    });

    // 清除数据
    document.getElementById('btnResetData').addEventListener('click', () => {
      if (confirm('确定要清除所有数据吗？此操作不可撤销。')) {
        App.data = Storage._defaults();
        Storage.save(App.data);
        Timer.init();
        this._renderTasks();
        App.updateStats();
        this._loadSettings();
      }
    });

    // 请求通知权限（浏览器环境）
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  },

  updateModeTabs() {
    document.querySelectorAll('.mode-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.mode === Timer.mode);
    });
  },

  _addTask() {
    const input = document.getElementById('taskInput');
    const text = input.value.trim();
    if (!text) return;
    const id = Date.now().toString();
    App.data.tasks.push({
      id,
      text,
      completed: false,
      createdAt: new Date().toISOString()
    });
    Storage.save(App.data);
    input.value = '';
    this._renderTasks({ newId: id });
  },

  _deleteTask(id) {
    App.data.tasks = App.data.tasks.filter(t => t.id !== id);
    Storage.save(App.data);
    this._renderTasks({ flip: true });
  },

  _toggleTask(id) {
    const task = App.data.tasks.find(t => t.id === id);
    if (!task) return;
    task.completed = !task.completed;
    if (task.completed) {
      task.completedAt = new Date().toISOString();
    } else {
      delete task.completedAt;
    }
    Storage.save(App.data);
    this._renderTasks({ flip: true, completedId: task.completed ? id : null });
  },

  _renderTasks(animOptions = {}) {
    const list = document.getElementById('taskList');
    let tasks = App.data.tasks;

    if (tasks.length === 0) {
      list.innerHTML = '<div class="empty-state">暂无任务，添加一个吧 ✨</div>';
      return;
    }

    // 排序：未完成在前，已完成在后；各自组内保持原序
    const sorted = [...tasks];
    sorted.sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.completed && b.completed) {
        // 新完成的排在已完成组最下方
        const aTime = a.completedAt ? new Date(a.completedAt).getTime() : 0;
        const bTime = b.completedAt ? new Date(b.completedAt).getTime() : 0;
        return aTime - bTime;
      }
      return 0;
    });

    // FLIP: 记录旧位置
    const oldPositions = {};
    if (animOptions.flip) {
      list.querySelectorAll('.task-item').forEach(el => {
        oldPositions[el.dataset.id] = el.getBoundingClientRect().top;
      });
    }

    // 渲染
    list.innerHTML = sorted.map(t => {
      const isNew = animOptions.newId === t.id;
      const isCompleting = animOptions.completedId === t.id;
      return `
        <li class="task-item${isNew ? ' task-new' : ''}${isCompleting ? ' task-completing' : ''}"
            data-id="${t.id}" onclick="UI._toggleTask('${t.id}')">
          <input type="checkbox" class="task-checkbox" ${t.completed ? 'checked' : ''}
                 onclick="event.stopPropagation()" onchange="UI._toggleTask('${t.id}')">
          <span class="task-text${t.completed ? ' done' : ''}">${this._escapeHtml(t.text)}</span>
          <button class="task-delete" onclick="event.stopPropagation(); UI._deleteTask('${t.id}')">✕</button>
        </li>
      `;
    }).join('');

    // FLIP: 从旧位置动画到新位置
    if (animOptions.flip) {
      list.querySelectorAll('.task-item').forEach(el => {
        const oldTop = oldPositions[el.dataset.id];
        if (oldTop !== undefined) {
          const newTop = el.getBoundingClientRect().top;
          const delta = oldTop - newTop;
          if (Math.abs(delta) > 0.5) {
            el.style.transform = `translateY(${delta}px)`;
            el.style.transition = 'none';
            requestAnimationFrame(() => {
              el.style.transition = 'transform 0.35s ease';
              el.style.transform = '';
            });
          }
        }
      });
    }
  },

  _loadSettings() {
    const s = App.data.settings;
    document.getElementById('setFocus').value = s.focus;
    document.getElementById('setShortBreak').value = s.shortBreak;
    document.getElementById('setLongBreak').value = s.longBreak;
    document.getElementById('setAutoStart').checked = s.autoStart;
    document.getElementById('setNotifications').checked = s.notifications;
    document.getElementById('setWhiteNoise').value = s.whiteNoise;
    document.getElementById('setAlarmVolume').value = s.alarmVolume;
    document.getElementById('setTheme').value = s.theme || 'dark';
  },

  _saveSettings() {
    const s = App.data.settings;
    s.focus = parseInt(document.getElementById('setFocus').value) || 25;
    s.shortBreak = parseInt(document.getElementById('setShortBreak').value) || 5;
    s.longBreak = parseInt(document.getElementById('setLongBreak').value) || 15;
    s.autoStart = document.getElementById('setAutoStart').checked;
    s.notifications = document.getElementById('setNotifications').checked;
    s.whiteNoise = document.getElementById('setWhiteNoise').value;
    s.alarmVolume = parseInt(document.getElementById('setAlarmVolume').value) || 70;
    s.theme = document.getElementById('setTheme').value;

    Storage.save(App.data);

    // 即时应用白噪音
    App.whiteNoise.setVolume(s.alarmVolume / 100);
    SoundEffects.setVolume(s.alarmVolume / 100);
    App.whiteNoise.start(s.whiteNoise);

    // 即时应用时长
    Timer._readSettings();
    Timer._updateUI();
  },

  _escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }
};

// ============================================================
// APP - 应用主控
// ============================================================
const App = {
  data: null,
  whiteNoise: new WhiteNoiseGenerator(),

  init() {
    this.data = Storage.load();
    this.applyTheme();
    Timer.init();
    UI.init();
    this.updateStats();
    UI._renderTasks();
    UI._loadSettings();

    // 应用初始白噪音设置
    const s = this.data.settings;
    this.whiteNoise.setVolume(s.alarmVolume / 100);
    SoundEffects.setVolume(s.alarmVolume / 100);
    if (s.whiteNoise !== 'off') {
      this.whiteNoise.start(s.whiteNoise);
    }
  },

  applyTheme() {
    const theme = this.data.settings.theme || 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  },

  addSession(type, durationSec) {
    this.data.sessions.push({
      timestamp: new Date().toISOString(),
      type,
      duration: durationSec
    });
    Storage.save(this.data);
  },

  updateStats() {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    // 今日统计
    const todaySessions = this.data.sessions.filter(s =>
      s.timestamp.slice(0, 10) === todayStr && s.type === 'focus'
    );
    const todayCount = todaySessions.length;
    const todayMinutes = Math.floor(todaySessions.reduce((sum, s) => sum + s.duration, 0) / 60);

    document.getElementById('statToday').textContent = todayCount;
    document.getElementById('statFocusTime').textContent = todayMinutes + 'm';
    document.getElementById('todayCount').textContent = '今日: ' + todayCount;

    // 本周统计柱状图
    const weekDays = this._getWeekDays(now);
    const chart = document.getElementById('weekChart');
    const maxCount = Math.max(...weekDays.map(d => d.count), 1);

    let weekTotal = 0;
    chart.innerHTML = weekDays.map((d, i) => {
      weekTotal += d.count;
      const height = (d.count / maxCount) * 70;
      const isToday = i === weekDays.length - 1;
      return `
        <div class="bar-wrapper">
          <span class="bar-count">${d.count}</span>
          <div class="bar${isToday ? ' today' : ''}" style="height:${Math.max(height, 2)}px"></div>
          <span class="bar-label">${d.label}</span>
        </div>`;
    }).join('');

    document.getElementById('statWeekTotal').textContent = weekTotal;
  },

  _getWeekDays(now) {
    const days = [];
    const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
    // 找到本周一
    const dayOfWeek = now.getDay();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((dayOfWeek + 6) % 7));

    for (let i = 0; i < 7; i++) {
      const date = new Date(monday);
      date.setDate(monday.getDate() + i);
      const dateStr = date.toISOString().slice(0, 10);
      const count = this.data.sessions.filter(s =>
        s.timestamp.slice(0, 10) === dateStr && s.type === 'focus'
      ).length;
      days.push({ label: dayNames[date.getDay()], count });
    }
    return days;
  }
};

// ============================================================
// STARTUP
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
