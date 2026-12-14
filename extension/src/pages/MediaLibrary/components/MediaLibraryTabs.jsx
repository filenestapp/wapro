import { File, Folder, Image, Music, Video } from 'lucide-react';
import React from 'react';
import UnifiedTabs from '../../../components/ui/UnifiedTabs';

/**
 * Media Library Tabs Component
 * Filter tabs for different media types
 */
const MediaLibraryTabs = ({ types, selectedType, onTypeFilter }) => {
  const getMediaTypeIcon = (type) => {
    switch (type) {
      case 'image':
        return <Image />;
      case 'video':
        return <Video />;
      case 'audio':
        return <Music />;
      case 'document':
        return <File />;
      default:
        return <Folder/>;
    }
  };

  const tabs = types.map(type => ({
    key: type.value,
    label: type.label,
    icon: getMediaTypeIcon(type.value),
    count: type.count,
    showBadge: true
  }));

  return (
    <div>
      <UnifiedTabs
        tabs={tabs}
        activeTab={selectedType}
        onTabChange={onTypeFilter}
        style="workflow"
      />
    </div>
  );
};

export default MediaLibraryTabs;
