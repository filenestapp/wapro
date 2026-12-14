import { useEffect, useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import whatsappService from '../../../services/whatsapp';

export const useWhatsAppConnection = () => {
  const [whatsappConnected, setWhatsappConnected] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const connectedRef = useRef(false);

  useEffect(() => {
    const handleStatusChange = ({ ready, user }) => {
      setWhatsappConnected(ready);
      setCurrentUser(user);
    };

    whatsappService.on('status-changed', handleStatusChange);

    const initializeConnectionStatus = async () => {
      if (connectedRef.current) return;
      try {
        const connectionInfo = whatsappService.getConnectionInfo();
        if (connectionInfo.ready) {
          setWhatsappConnected(connectionInfo.ready);
          setCurrentUser(connectionInfo.user);
        } else {
          setTimeout(() => {
            const updatedInfo = whatsappService.getConnectionInfo();
            setWhatsappConnected(updatedInfo.ready);
            setCurrentUser(updatedInfo.user);
          }, 2000);
        }
      } catch (error) {
        debugLogger.warn('Failed to check WhatsApp status:', error);
        setWhatsappConnected(false);
      }
    };

    initializeConnectionStatus();

    return () => {
      whatsappService.off('status-changed', handleStatusChange);
    };
  }, []);

  useEffect(() => {
    connectedRef.current = whatsappConnected === true;
  }, [whatsappConnected]);

  return { whatsappConnected, currentUser };
};

export default useWhatsAppConnection;
