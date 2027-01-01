const interactionEvents = ['keydown', 'pointerdown', 'touchstart'] as const;

/**
 * До первого действия пользователя программно сфокусированный заголовок после
 * загрузки или обновления страницы не должен показывать видимый контур фокуса.
 */
export function revealFocusOutlineAfterInput(): void {
  function reveal() {
    document.documentElement.dataset.userInteracted = '';
    for (const event of interactionEvents) window.removeEventListener(event, reveal, true);
  }
  for (const event of interactionEvents) window.addEventListener(event, reveal, true);
}
