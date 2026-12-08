// TaggedViewer 使い方マニュアルの画面操作
// 依存なし。GitHub Pages でそのまま動く。

(() => {
  const drawer = document.getElementById('drawer')
  const scrim = document.getElementById('scrim')
  const menuButton = document.getElementById('menu-button')
  const fab = document.getElementById('to-top')
  const links = Array.from(document.querySelectorAll('.drawer__link'))
  const sections = links
    .map((link) => {
      const id = link.getAttribute('href')
      return id && id.startsWith('#') ? document.querySelector(id) : null
    })
    .filter(Boolean)

  const isMobile = () => window.matchMedia('(max-width: 1024px)').matches

  const setDrawer = (open) => {
    if (!drawer || !scrim || !menuButton) return
    drawer.classList.toggle('is-open', open)
    scrim.classList.toggle('is-open', open)
    menuButton.setAttribute('aria-expanded', String(open))
    if (open) {
      const first = drawer.querySelector('.drawer__link')
      if (first) first.focus({ preventScroll: true })
    }
  }

  if (menuButton) {
    menuButton.addEventListener('click', () => {
      setDrawer(!drawer.classList.contains('is-open'))
    })
  }

  if (scrim) {
    scrim.addEventListener('click', () => setDrawer(false))
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setDrawer(false)
  })

  // モバイルでは目次をクリックしたら閉じる
  links.forEach((link) => {
    link.addEventListener('click', () => {
      if (isMobile()) setDrawer(false)
    })
  })

  // 画面幅が広がったらモバイル用の開閉状態を戻す
  window.addEventListener('resize', () => {
    if (!isMobile()) setDrawer(false)
  })

  // 目次の現在位置をハイライトする
  if ('IntersectionObserver' in window && sections.length > 0) {
    const byId = new Map(links.map((link) => [link.getAttribute('href'), link]))

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          links.forEach((link) => {
            link.classList.toggle(
              'is-active',
              link.getAttribute('href') === `#${entry.target.id}`
            )
          })
          if (entry.target.id) {
            const active = byId.get(`#${entry.target.id}`)
            if (active) active.setAttribute('aria-current', 'location')
            links.forEach((link) => {
              if (link !== active) link.removeAttribute('aria-current')
            })
          }
        })
      },
      { rootMargin: '-20% 0px -70% 0px', threshold: 0 }
    )

    sections.forEach((section) => observer.observe(section))
  }

  // 一定量スクロールしたらトップへ戻るボタンを出す
  const updateFab = () => {
    if (!fab) return
    fab.classList.toggle('is-visible', window.scrollY > 720)
  }

  window.addEventListener('scroll', updateFab, { passive: true })
  updateFab()

  if (fab) {
    fab.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    })
  }
})()
