import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface UiState {
  trackerView: 'board' | 'table';
  calendarView: 'month' | 'week';
  setTrackerView: (v: UiState['trackerView']) => void;
  setCalendarView: (v: UiState['calendarView']) => void;
}

/** View choices only. Nothing personal is kept in the browser. */
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      trackerView: 'board', calendarView: 'month',
      setTrackerView: (trackerView) => set({ trackerView }), setCalendarView: (calendarView) => set({ calendarView }),
    }),
    { name: 'careerpilot-ui' },
  ),
);
