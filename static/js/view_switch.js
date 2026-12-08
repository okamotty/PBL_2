// ===== 地図 / リスト の切り替えスライドボタン =====
// タップした側につまみを動かしてから、その画面へ移動する

document.querySelectorAll('.view-switch').forEach(switcher => {
    const reduceMotion =
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    switcher.addEventListener('click', event => {
        const option = event.target.closest('.view-switch-option');

        if (!option || option.classList.contains('is-active')) {
            // 今の画面のボタンは何もしない
            if (option) event.preventDefault();
            return;
        }

        // 新しいタブで開く操作（Ctrl+クリックなど）はそのまま
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;

        event.preventDefault();

        switcher.dataset.active = option.dataset.view;
        switcher.querySelectorAll('.view-switch-option').forEach(item => {
            item.classList.toggle('is-active', item === option);
        });

        setTimeout(() => {
            location.href = option.href;
        }, reduceMotion ? 0 : 200);
    });
});

// 戻るボタンでこの画面に戻ってきたとき、つまみを元の位置に戻す
window.addEventListener('pageshow', event => {
    if (!event.persisted) return;

    document.querySelectorAll('.view-switch').forEach(switcher => {
        const current = switcher.querySelector('[aria-current="page"]');

        if (!current) return;

        switcher.dataset.active = current.dataset.view;
        switcher.querySelectorAll('.view-switch-option').forEach(item => {
            item.classList.toggle('is-active', item === current);
        });
    });
});
