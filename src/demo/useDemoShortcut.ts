import { useEffect } from 'react';
import { useDemoStore } from './demoStore';

export function useDemoShortcut() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;
      if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        const state = useDemoStore.getState();
        if (state.isDemoActive) {
          // The picker already loaded the engine. Do not import its meeting
          // stores in windows that have never entered a demo.
          void import('./demoEngine').then(({ exitDemo }) => {
            const current = useDemoStore.getState();
            if (current.isDemoActive && current.activeScenario === state.activeScenario) exitDemo();
          });
        } else if (state.pickerOpen) {
          state.closePicker();
        } else {
          state.openPicker();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
}
