(function () {
  function isMobileViewport() {
    return window.innerWidth < 1024;
  }

  function hasOpenModal() {
    return !!document.querySelector('.modal-backdrop.open, .more-sheet.open');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const sidebar = document.querySelector('.sidebar');
    const sidebarNav = document.querySelector('.sidebar-nav');
    const brandBadge = document.querySelector('.mobile-brand-badge');
    if (!sidebar) return;

    // 1. Создаём затемнённый фон для шторки
    const backdrop = document.createElement('div');
    backdrop.id = 'drawerBackdrop';
    backdrop.className = 'drawer-backdrop';
    document.body.appendChild(backdrop);

    // 2. Создаём индикатор Pull-to-refresh
    const ptrEl = document.createElement('div');
    ptrEl.id = 'ptrIndicator';
    ptrEl.className = 'ptr-indicator';
    ptrEl.innerHTML = '<span class="ptr-icon">↓</span><span class="ptr-text">Потяните для синхронизации</span>';
    document.body.appendChild(ptrEl);
    const ptrText = ptrEl.querySelector('.ptr-text');

    let drawerOpen = false;
    let ptrSyncing = false;

    function lockPageScroll(lock) {
      document.documentElement.classList.toggle('drawer-locked', lock);
      document.body.classList.toggle('drawer-locked', lock);
    }

    function openDrawer() {
      if (!isMobileViewport()) return;
      drawerOpen = true;
      sidebar.style.transform = '';
      backdrop.style.opacity = '';
      sidebar.classList.remove('drawer-dragging');
      sidebar.classList.add('drawer-open');
      backdrop.classList.add('open');
      lockPageScroll(true);
    }

    function closeDrawer() {
      drawerOpen = false;
      sidebar.style.transform = '';
      backdrop.style.opacity = '';
      sidebar.classList.remove('drawer-dragging', 'drawer-open');
      backdrop.classList.remove('open');
      lockPageScroll(false);
    }

    function toggleDrawer() {
      if (drawerOpen) closeDrawer();
      else openDrawer();
    }

    // Открытие по тапу на иконку в левом верхнем углу
    if (brandBadge) {
      brandBadge.setAttribute('role', 'button');
      brandBadge.setAttribute('aria-label', 'Открыть меню');
      brandBadge.addEventListener('click', (e) => {
        if (!isMobileViewport()) return;
        e.stopPropagation();
        toggleDrawer();
      });
    }

    // Закрытие по тапу на затемнённый фон
    backdrop.addEventListener('click', closeDrawer);

    // Автозакрытие при выборе любого раздела в меню
    sidebar.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (isMobileViewport() && drawerOpen) closeDrawer();
      });
    });

    // Сброс при развороте окна до десктопного размера
    window.addEventListener('resize', () => {
      if (!isMobileViewport() && drawerOpen) closeDrawer();
    });

    // ==================== ЖЕСТЫ: СВАЙП МЕНЮ И PULL-TO-REFRESH ====================
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let lastPull = 0;
    let gestureMode = ''; // 'open-drawer' | 'close-drawer' | 'block-scroll' | 'ptr' | 'ignore'
    let sidebarWidth = 280;
    let touchInsideScrollableNav = false;

    const TOP_LEFT_ZONE_X = 200;
    const TOP_LEFT_ZONE_Y = 260;
    const PTR_THRESHOLD = 62;

    document.addEventListener('touchstart', (e) => {
      if (!isMobileViewport() || e.touches.length !== 1) return;
      if (hasOpenModal()) {
        gestureMode = 'ignore';
        return;
      }
      const target = e.target;
      if (target && target.closest('input, textarea, select')) {
        gestureMode = 'ignore';
        return;
      }

      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      lastDx = 0;
      lastPull = 0;
      gestureMode = '';
      sidebarWidth = sidebar.offsetWidth || 280;
      touchInsideScrollableNav = !!(
        drawerOpen &&
        sidebarNav &&
        target &&
        target.closest('.sidebar-nav') &&
        sidebarNav.scrollHeight > sidebarNav.clientHeight
      );
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!isMobileViewport() || gestureMode === 'ignore' || e.touches.length !== 1) return;

      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (!gestureMode) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;

        if (drawerOpen) {
          if (dx < -8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            gestureMode = 'close-drawer';
            sidebar.classList.add('drawer-dragging');
          } else if (touchInsideScrollableNav) {
            gestureMode = 'ignore';
            return;
          } else {
            gestureMode = 'block-scroll';
          }
        } else {
          const inTopLeft = startX <= TOP_LEFT_ZONE_X && startY <= TOP_LEFT_ZONE_Y;
          const atPageTop = (window.scrollY || document.documentElement.scrollTop || 0) <= 2;

          if (inTopLeft && dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            gestureMode = 'open-drawer';
            sidebar.classList.add('drawer-dragging');
          } else if (atPageTop && !ptrSyncing && dy > 12 && dy > Math.abs(dx) * 1.4) {
            gestureMode = 'ptr';
          } else {
            gestureMode = 'ignore';
            return;
          }
        }
      }

      // 0. Блокируем прокрутку фона при открытой шторке
      if (gestureMode === 'block-scroll') {
        e.preventDefault();
        return;
      }

      // 1. Вытягивание меню из левого верхнего угла
      if (gestureMode === 'open-drawer') {
        e.preventDefault();
        lastDx = Math.max(0, Math.min(sidebarWidth, dx));
        const progress = lastDx / sidebarWidth;
        sidebar.style.transform = `translateX(${lastDx - sidebarWidth}px)`;
        backdrop.style.opacity = String(progress);
        return;
      }

      // 2. Закрытие открытого меню свайпом влево
      if (gestureMode === 'close-drawer') {
        e.preventDefault();
        lastDx = Math.min(0, Math.max(-sidebarWidth, dx));
        const progress = 1 + lastDx / sidebarWidth;
        sidebar.style.transform = `translateX(${lastDx}px)`;
        backdrop.style.opacity = String(Math.max(0, progress));
        return;
      }

      // 3. Pull-to-refresh
      if (gestureMode === 'ptr') {
        if (dy <= 0) {
          ptrEl.classList.remove('visible', 'ready');
          lastPull = 0;
          return;
        }
        e.preventDefault();
        lastPull = Math.min(100, dy * 0.5);
        ptrEl.classList.add('visible');
        ptrEl.style.transform = `translate(-50%, ${Math.round(lastPull * 0.45)}px)`;
        if (lastPull >= PTR_THRESHOLD) {
          ptrEl.classList.add('ready');
          ptrText.textContent = 'Отпустите для синхронизации';
        } else {
          ptrEl.classList.remove('ready');
          ptrText.textContent = 'Потяните для синхронизации';
        }
      }
    }, { passive: false });

    function finishGesture() {
      if (gestureMode === 'open-drawer') {
        if (lastDx > 65) openDrawer();
        else closeDrawer();
      } else if (gestureMode === 'close-drawer') {
        if (lastDx < -60) closeDrawer();
        else openDrawer();
      } else if (gestureMode === 'ptr') {
        if (lastPull >= PTR_THRESHOLD && !ptrSyncing) {
          triggerPullRefresh();
        } else {
          hidePtrIndicator();
        }
      }
      gestureMode = '';
    }

    function hidePtrIndicator() {
      ptrEl.classList.remove('visible', 'ready', 'loading');
      ptrEl.style.transform = '';
      ptrText.textContent = 'Потяните для синхронизации';
    }

    async function triggerPullRefresh() {
      ptrSyncing = true;
      ptrEl.classList.remove('ready');
      ptrEl.classList.add('visible', 'loading');
      ptrEl.style.transform = 'translate(-50%, 16px)';
      ptrText.textContent = 'Синхронизация...';

      try {
        if (typeof window.syncNow === 'function') {
          await window.syncNow();
        }
      } finally {
        setTimeout(() => {
          ptrSyncing = false;
          hidePtrIndicator();
        }, 350);
      }
    }

    document.addEventListener('touchend', finishGesture, { passive: true });
    document.addEventListener('touchcancel', finishGesture, { passive: true });
  });
})();
