import React from 'react';
import CalendarModule from '../../../components/CalendarModule';

const CalendarSection = ({ showCalendar, onDateClick, getEventsForDate }) => {
  if (!showCalendar) return null;

  return (
    <div className="mb-6">
      <CalendarModule onDateClick={onDateClick} getEventsForDate={getEventsForDate} eventColor="purple" />
    </div>
  );
};

export default CalendarSection;
