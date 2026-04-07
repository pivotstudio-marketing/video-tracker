/*!
 * video-tracker.js v0.1.0
 * YouTube video engagement tracker
 * https://github.com/pivotstudio-marketing/video-tracker
 * MIT License | Pivot Studio
 */

(function (global) {
  'use strict';

  var DEFAULT_MILESTONES = [25, 50, 75, 100];

  /* ─── 유틸 ─────────────────────────────────────────── */

  function generateSessionId() {
    return Math.random().toString(36).slice(2, 10) + '-' + Date.now();
  }

  function now() {
    var d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()]
      .map(function (v) { return v < 10 ? '0' + v : v; })
      .join(':');
  }

  function send(apiUrl, payload) {
    if (!apiUrl) return;
    fetch(apiUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).catch(function (err) {
      console.warn('[video-tracker] send error:', err);
    });
  }

  /* ─── YouTube 어댑터 ─────────────────────────────────── */

  function YouTubeAdapter(videoId, container, callbacks) {
    this.videoId   = videoId;
    this.container = container;
    this.callbacks = callbacks;
    this.player    = null;
    this._init();
  }

  YouTubeAdapter.prototype._init = function () {
    var self = this;

    function setup() {
      self.player = new YT.Player(self.container, {
        videoId: self.videoId,
        playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: function () {
            self.callbacks.onReady && self.callbacks.onReady();
          },
          onStateChange: function (e) {
            self.callbacks.onStateChange && self.callbacks.onStateChange(e.data);
          }
        }
      });
    }

    if (global.YT && global.YT.Player) {
      setup();
    } else {
      var prev = global.onYouTubeIframeAPIReady;
      global.onYouTubeIframeAPIReady = function () {
        prev && prev();
        setup();
      };
      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        var s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(s);
      }
    }
  };

  YouTubeAdapter.prototype.getCurrentTime = function () {
    return this.player ? this.player.getCurrentTime() : 0;
  };

  YouTubeAdapter.prototype.getDuration = function () {
    return this.player ? this.player.getDuration() : 0;
  };

  YouTubeAdapter.STATES = {
    PLAYING: 1,
    PAUSED:  2,
    ENDED:   0
  };

  /* ─── 트래커 코어 ────────────────────────────────────── */

  function VideoTracker(options) {
    if (!(this instanceof VideoTracker)) {
      return new VideoTracker(options);
    }

    if (!options || !options.videoId) {
      console.error('[video-tracker] videoId is required.');
      return;
    }

    this.videoId    = options.videoId;
    this.apiUrl     = options.apiUrl     || null;
    this.milestones = options.milestones || DEFAULT_MILESTONES;
    this.onEvent    = options.onEvent    || null;    // 커스텀 콜백
    this.containerId = options.containerId || ('vt-' + this.videoId);

    this.sessionId  = generateSessionId();
    this.reached    = {};
    this.interval   = null;
    this.startTime  = null;
    this.totalWatch = 0;
    this.playCount  = 0;
    this.pauseCount = 0;

    this._ensureContainer();
    this._initAdapter();
  }

  VideoTracker.prototype._ensureContainer = function () {
    if (!document.getElementById(this.containerId)) {
      console.error('[video-tracker] No element found with id: ' + this.containerId +
        '. Add <div id="' + this.containerId + '"></div> to your HTML.');
    }
  };

  VideoTracker.prototype._initAdapter = function () {
    var self = this;
    var S    = YouTubeAdapter.STATES;

    this.adapter = new YouTubeAdapter(
      this.videoId,
      this.containerId,
      {
        onReady: function () {
          self._emit('ready', { videoId: self.videoId });
        },
        onStateChange: function (state) {
          if (state === S.PLAYING)  self._onPlay();
          if (state === S.PAUSED)   self._onPause();
          if (state === S.ENDED)    self._onEnd();
        }
      }
    );
  };

  VideoTracker.prototype._onPlay = function () {
    this.playCount++;
    this.startTime = Date.now();
    if (!this.interval) {
      var self = this;
      this.interval = setInterval(function () {
        self._checkMilestones();
      }, 1000);
    }
    this._emit('play', {
      playCount: this.playCount,
      currentTime: Math.round(this.adapter.getCurrentTime())
    });
  };

  VideoTracker.prototype._onPause = function () {
    this.pauseCount++;
    this._accumulateWatch();
    clearInterval(this.interval);
    this.interval = null;
    this._emit('pause', {
      pauseCount:  this.pauseCount,
      currentTime: Math.round(this.adapter.getCurrentTime()),
      duration:    Math.round(this.adapter.getDuration()),
      totalWatch:  this.totalWatch
    });
  };

  VideoTracker.prototype._onEnd = function () {
    this._accumulateWatch();
    clearInterval(this.interval);
    this.interval = null;
    this._checkMilestones();
    this._emit('end', {
      totalWatch: this.totalWatch,
      duration:   Math.round(this.adapter.getDuration())
    });
  };

  VideoTracker.prototype._accumulateWatch = function () {
    if (this.startTime) {
      this.totalWatch += Math.round((Date.now() - this.startTime) / 1000);
      this.startTime = null;
    }
  };

  VideoTracker.prototype._checkMilestones = function () {
    var cur = this.adapter.getCurrentTime();
    var dur = this.adapter.getDuration();
    if (!dur) return;

    var pct = Math.round((cur / dur) * 100);
    var self = this;

    this.milestones.forEach(function (m) {
      if (pct >= m && !self.reached[m]) {
        self.reached[m] = true;
        self._emit('milestone', {
          milestone:   m,
          currentTime: Math.round(cur),
          duration:    Math.round(dur)
        });
      }
    });
  };

  VideoTracker.prototype._emit = function (type, data) {
    var payload = Object.assign({
      type:      type,
      videoId:   this.videoId,
      sessionId: this.sessionId,
      timestamp: now()
    }, data);

    // 1. 커스텀 콜백
    if (typeof this.onEvent === 'function') {
      this.onEvent(payload);
    }

    // 2. API 전송 (Google Apps Script / 자체 서버)
    if (this.apiUrl) {
      send(this.apiUrl, payload);
    }

    // 3. 디버그 로그
    console.debug('[video-tracker]', payload);
  };

  /* ─── 전역 config (공통 apiUrl 설정용) ──────────────── */

  var _globalConfig = {};

  VideoTracker.config = function (options) {
    Object.assign(_globalConfig, options);
  };

  /* ─── 팩토리 함수 (전역 config 병합) ────────────────── */

  function createTracker(options) {
    var merged = Object.assign({}, _globalConfig, options);
    return new VideoTracker(merged);
  }

  createTracker.config = VideoTracker.config;

  /* ─── Export ────────────────────────────────────────── */

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = createTracker;
  } else {
    global.VideoTracker = createTracker;
  }

})(typeof window !== 'undefined' ? window : this);
