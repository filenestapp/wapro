# Message Editors

Reusable message type editor components for WhatsApp interactive messages.

## Components

### ListMessageEditor

Editor for WhatsApp list messages with button text, sections, and rows.

**Location**: `extension/src/components/ui/messageEditors/ListMessageEditor.jsx`

**Props**:
- `listConfig` (Object): List configuration with buttonText, title, description, footer, and sections
- `onConfigChange` (Function): Callback for updating top-level config fields
- `onAddSection` (Function): Callback to add a new section
- `onRemoveSection` (Function): Callback to remove a section by index
- `onUpdateSection` (Function): Callback to update a section field
- `onAddRow` (Function): Callback to add a row to a section
- `onRemoveRow` (Function): Callback to remove a row from a section
- `onUpdateRow` (Function): Callback to update a row field

**Usage**:
```jsx
import { ListMessageEditor } from '../../../components/ui/messageEditors';

<ListMessageEditor
  listConfig={listConfig}
  onConfigChange={(field, value) => setListConfig({...listConfig, [field]: value})}
  onAddSection={() => {
    const newSection = { title: 'New Section', rows: [] };
    setListConfig({...listConfig, sections: [...listConfig.sections, newSection]});
  }}
  onRemoveSection={(index) => {
    const updatedSections = listConfig.sections.filter((_, i) => i !== index);
    setListConfig({...listConfig, sections: updatedSections});
  }}
  onUpdateSection={(sectionIndex, field, value) => {
    const updatedSections = listConfig.sections.map((section, i) =>
      i === sectionIndex ? {...section, [field]: value} : section
    );
    setListConfig({...listConfig, sections: updatedSections});
  }}
  onAddRow={(sectionIndex) => {
    const updatedSections = listConfig.sections.map((section, i) => {
      if (i === sectionIndex) {
        const newRow = { rowId: `row_${Date.now()}`, title: 'New Option', description: '' };
        return {...section, rows: [...section.rows, newRow]};
      }
      return section;
    });
    setListConfig({...listConfig, sections: updatedSections});
  }}
  onRemoveRow={(sectionIndex, rowIndex) => {
    const updatedSections = listConfig.sections.map((section, i) => {
      if (i === sectionIndex) {
        return {...section, rows: section.rows.filter((_, rI) => rI !== rowIndex)};
      }
      return section;
    });
    setListConfig({...listConfig, sections: updatedSections});
  }}
  onUpdateRow={(sectionIndex, rowIndex, field, value) => {
    const updatedSections = listConfig.sections.map((section, i) => {
      if (i === sectionIndex) {
        return {
          ...section,
          rows: section.rows.map((row, rI) =>
            rI === rowIndex ? {...row, [field]: value} : row
          )
        };
      }
      return section;
    });
    setListConfig({...listConfig, sections: updatedSections});
  }}
/>
```

### EventMessageEditor

Editor for WhatsApp event messages with time, location, and call type options.

**Location**: `extension/src/components/ui/messageEditors/EventMessageEditor.jsx`

**Props**:
- `eventConfig` (Object): Event configuration with name, description, startTime, endTime, location, and callType
- `startTimeMode` (String): 'absolute' or 'relative'
- `endTimeMode` (String): 'absolute' or 'relative'
- `startTimeRelative` (Object): Relative time config for start time
- `endTimeRelative` (Object): Relative time config for end time
- `onConfigChange` (Function): Callback for updating config fields
- `onStartTimeModeChange` (Function): Callback to change start time mode
- `onEndTimeModeChange` (Function): Callback to change end time mode
- `onStartTimeRelativeChange` (Function): Callback for relative start time changes
- `onEndTimeRelativeChange` (Function): Callback for relative end time changes
- `eventTimeError` (String): Validation error message
- `onValidateEventTimes` (Function): Callback to validate event times

**Usage**:
```jsx
import { EventMessageEditor } from '../../../components/ui/messageEditors';

<EventMessageEditor
  eventConfig={eventConfig}
  startTimeMode="absolute"
  endTimeMode="absolute"
  startTimeRelative={{ base: 'TODAY', offset: '0', unit: 'H' }}
  endTimeRelative={{ base: 'TODAY', offset: '0', unit: 'H' }}
  onConfigChange={(field, value) => {
    if (field === 'location') {
      setEventConfig({...eventConfig, location: { ...eventConfig.location, ...value }});
    } else {
      setEventConfig({...eventConfig, [field]: value});
    }
  }}
  onStartTimeModeChange={() => {}}
  onEndTimeModeChange={() => {}}
  onStartTimeRelativeChange={() => {}}
  onEndTimeRelativeChange={() => {}}
  eventTimeError={null}
  onValidateEventTimes={() => {}}
/>
```

## Integration Points

### Used By:
- `extension/src/pages/BulkMessage/components/MessageEditor.jsx` - Bulk message creation
- `extension/src/pages/TodoList/components/TodoAddModal.jsx` - Todo auto-execute configuration

### Dependencies:
- `useTranslation` hook - For internationalization
- `authService` - For generating unique IDs in list rows
- `parseRelativeTime` utility - For parsing relative time strings
- Lucide React icons - For UI icons

## Data Structures

### List Config Structure
```javascript
{
  buttonText: "Select Option",
  title: "Menu Title",
  description: "Menu description",
  footer: "Footer text",
  sections: [
    {
      title: "Section 1",
      rows: [
        {
          rowId: "unique_row_id",
          title: "Option 1",
          description: "Description 1"
        }
      ]
    }
  ]
}
```

### Event Config Structure
```javascript
{
  name: "Event Name",
  description: "Event description",
  startTime: "2026-03-16T10:00:00.000Z",
  endTime: "2026-03-16T11:00:00.000Z",
  location: {
    name: "Location Name",
    degreesLatitude: 40.7128,
    degreesLongitude: -74.0060
  },
  callType: "voice" | "video"
}
```

## Notes

- Both components support dark mode through className utilities
- Form validation is handled by parent components
- Components use `input-field` CSS class for consistent styling
- Components are fully compatible with WhatsApp's message format requirements
