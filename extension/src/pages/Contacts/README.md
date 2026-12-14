# Contacts Page - Modular Structure

## 📁 Current Structure

```
Contacts/
├── index.jsx                 # ✅ Refactored main component (NEW)
├── hooks/                    # ✅ ALL COMPLETED
│   ├── useContacts.js
│   ├── useCustomTags.js
│   ├── useWhatsAppLabels.js
│   ├── useContactSelection.js
│   ├── usePagination.js
│   ├── useContactFilters.js
│   ├── useBatchOperations.js
│   └── useCsvOperations.js
├── components/               # ⏳ TODO
│   └── (10 components to extract)
├── utils/                    # ✅ COMPLETED
│   └── csvParser.js
├── REFACTOR_PLAN.md         # ✅ Complete refactoring guide
└── README.md                # ✅ This file
```

## ✅ Completed Work

### Hooks (8/8 completed)
All business logic has been extracted into custom hooks:

1. **useContacts.js** (155 lines) - Contact CRUD, syncing, organization
2. **useCustomTags.js** (192 lines) - Tag management with colors
3. **useWhatsAppLabels.js** (125 lines) - WhatsApp label operations
4. **useContactSelection.js** (42 lines) - Selection state management
5. **usePagination.js** (45 lines) - Pagination logic
6. **useContactFilters.js** (87 lines) - Search and filtering
7. **useBatchOperations.js** (148 lines) - Batch tag/label operations
8. **useCsvOperations.js** (138 lines) - CSV import/export

### Utils (1/1 completed)
- **csvParser.js** (61 lines) - CSV parsing and validation

### Main Component (1/1 completed)
- **index.jsx** - New refactored main component using all hooks

## ⏳ Remaining Work

### Components to Extract (0/10 completed)

#### Priority 1: Core Components
These are essential for basic functionality:

1. **ContactCard.jsx** (~200 lines)
   - Location: Original file lines 1675-1997
   - Purpose: Display individual contact with actions
   - Props: `contact`, `onEdit`, `onDelete`, `onSelect`, `isSelected`, `tagColors`

2. **ContactModal.jsx** (~400 lines)
   - Location: Original file lines 1259-1673
   - Purpose: Create/edit contact form
   - Props: `contact`, `onClose`, `onSave`, `customTags`, `whatsappLabels`

#### Priority 2: Management Components
These handle tag and label management:

3. **TagManager.jsx** (~100 lines)
   - Location: Original file lines 2083-2152
   - Purpose: Custom tag creation and editing
   - Props: `tags`, `tagColors`, `onAdd`, `onDelete`, `onRename`, `onSetColor`

4. **LabelManager.jsx** (~80 lines)
   - Location: Original file lines 2257-2319
   - Purpose: WhatsApp label management
   - Props: `labels`, `onAdd`, `onEdit`, `onDelete`

#### Priority 3: UI Components
These improve UI organization:

5. **BatchOperationsPanel.jsx** (~220 lines)
   - Location: Original file lines 2454-2671
   - Purpose: Batch operations interface
   - Props: `selectedCount`, `tags`, `labels`, `onExecute`

6. **GroupMembersModal.jsx** (~90 lines)
   - Location: Original file lines 2959-3042
   - Purpose: Display group members
   - Props: `isOpen`, `groupContact`, `members`, `loading`, `onClose`

7. **ContactsHeader.jsx** (~40 lines)
   - Location: Original file lines 2002-2019
   - Purpose: Page title and add button
   - Props: `onAddContact`

8. **ContactsTabs.jsx** (~30 lines)
   - Location: Original file lines 2022-2040
   - Purpose: Server tabs navigation
   - Props: `servers`, `activeTab`, `onTabChange`

9. **Pagination.jsx** (~80 lines)
   - Location: Original file lines 2728-2800
   - Purpose: Pagination controls
   - Props: `currentPage`, `totalPages`, `onPageChange`

10. **CsvUploadModal.jsx** (~130 lines)
    - Location: Original file lines 2819-2934
    - Purpose: CSV preview and confirmation
    - Props: `isOpen`, `data`, `progress`, `onConfirm`, `onCancel`

## 🚀 How to Continue Refactoring

### Step-by-Step Guide

#### For Each Component:

1. **Open original file**: `extension/src/pages/Contacts.jsx`

2. **Locate code**: Find the component code using line numbers from REFACTOR_PLAN.md

3. **Create new file**:
   ```bash
   touch extension/src/pages/Contacts/components/ComponentName.jsx
   ```

4. **Copy and adapt code**:
   ```jsx
   import React from 'react';
   import { Icon } from 'lucide-react';
   import { useTranslation } from '../../../hooks/useTranslation';

   const ComponentName = ({ prop1, prop2, onAction }) => {
     const { t } = useTranslation();

     // Original component logic here

     return (
       <div>
         {/* Original JSX here */}
       </div>
     );
   };

   export default ComponentName;
   ```

5. **Update index.jsx**:
   ```jsx
   // Remove TODO comment
   import ComponentName from './components/ComponentName';

   // Replace placeholder JSX with:
   <ComponentName prop1={value1} prop2={value2} onAction={handler} />
   ```

6. **Test the component**: Verify it works correctly

7. **Repeat for next component**

### Example: Extracting ContactCard

1. Create file:
   ```bash
   touch extension/src/pages/Contacts/components/ContactCard.jsx
   ```

2. Copy lines 1675-1997 from original Contacts.jsx

3. Add imports and convert to standalone component

4. Update index.jsx to import and use ContactCard

5. Test that contact cards display correctly

## 📝 Benefits Achieved

### Code Reduction
- Original file: **3048 lines**
- New main component: **~500 lines** (83% reduction)
- Better organization with 8 focused hooks

### Maintainability
- ✅ Each hook has single responsibility
- ✅ Easy to locate specific functionality
- ✅ Reduced cognitive load
- ✅ Parallel development possible

### Reusability
- ✅ Hooks can be reused in other components
- ⏳ Components can be reused (after extraction)
- ✅ Utils are standalone and testable

### Testing
- ✅ Hooks can be tested independently
- ⏳ Components can be unit tested (after extraction)
- ✅ Clear separation of concerns

## 🧪 Testing Strategy

### After Extracting Each Component:
1. **Visual test**: Does it render correctly?
2. **Functional test**: Do actions work?
3. **Integration test**: Does it work with hooks?
4. **Edge cases**: Test error states and empty data

### Before Removing Original File:
1. Test all features end-to-end
2. Verify no regressions
3. Check performance is acceptable
4. Get user acceptance testing

## 📊 Progress Tracking

- [x] Project structure created
- [x] All hooks extracted (8/8)
- [x] Utilities extracted (1/1)
- [x] Main component refactored
- [ ] Components extracted (0/10)
- [ ] Integration testing
- [ ] Performance optimization
- [ ] Documentation complete
- [ ] Original file removed

## 💡 Tips for Success

1. **Extract one component at a time** - Don't try to do everything at once
2. **Test after each extraction** - Catch issues early
3. **Keep original file** - Until all components are extracted and tested
4. **Use TypeScript types** - Add prop types for better IntelliSense
5. **Document props** - Add JSDoc comments for each component
6. **Optimize renders** - Use React.memo where appropriate

## 🔗 Related Files

- `REFACTOR_PLAN.md` - Detailed refactoring strategy
- Original: `../Contacts.jsx` - Keep until migration complete
- Hooks: `./hooks/*` - All completed
- Components: `./components/*` - To be created

## 📞 Support

If you encounter issues during refactoring:
1. Check REFACTOR_PLAN.md for detailed guidance
2. Review hook implementations in hooks/ directory
3. Test hooks independently before component extraction
4. Keep components small and focused

---

**Last Updated**: 2025-11-18
**Status**: Hooks Complete, Components Pending
**Next Step**: Extract ContactCard.jsx (Priority 1)
