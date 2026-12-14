import { useState, type ReactNode } from 'react';
import { Row, Col, Card } from 'antd';
import UserFilterPanel, { type UserItem } from './UserFilterPanel';

interface UserSubPageLayoutProps {
  title: string;
  children: (userId: string | null, user: UserItem | null) => ReactNode;
}

export default function UserSubPageLayout({ title, children }: UserSubPageLayoutProps) {
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<UserItem | null>(null);

  const handleUserSelect = (userId: string, user: UserItem) => {
    setSelectedUserId(userId);
    setSelectedUser(user);
  };

  return (
    <Card title={title} className="portal-responsive-page portal-user-subpage-layout">
      <Row className="portal-user-subpage-layout__grid">
        <Col xs={24} md={7} lg={5} className="portal-user-subpage-layout__filter">
          <UserFilterPanel
            selectedUserId={selectedUserId}
            onUserSelect={handleUserSelect}
          />
        </Col>
        <Col xs={24} md={17} lg={19} className="portal-user-subpage-layout__content">
          {children(selectedUserId, selectedUser)}
        </Col>
      </Row>
    </Card>
  );
}
