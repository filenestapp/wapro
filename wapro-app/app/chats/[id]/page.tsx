import ChatDetail from './ChatDetail';

export function generateStaticParams() {
  return [{ id: '_chat_' }];
}

export default function ChatPage() {
  return <ChatDetail />;
}
