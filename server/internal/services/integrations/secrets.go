package integrations

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

var errUnreadable = errors.New("stored value cannot be read")

var keyID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

// Keyring encrypts the sign-in data of connections. The first key encrypts, all of them decrypt, so
// a new key can be put in front of the old one.
type Keyring struct {
	first string
	keys  map[string]cipher.AEAD
}

// ParseKeyring reads "id:key,id:key", each key being 32 bytes in base64. An empty setting gives nil.
// Errors name the position of an entry, never its content.
func ParseKeyring(setting string) (*Keyring, error) {
	if strings.TrimSpace(setting) == "" {
		return nil, nil
	}
	ring := &Keyring{keys: map[string]cipher.AEAD{}}
	for i, entry := range strings.Split(setting, ",") {
		id, encoded, _ := strings.Cut(strings.TrimSpace(entry), ":")
		if !keyID.MatchString(id) {
			return nil, fmt.Errorf("entry %d needs the form id:key, with an id of letters, digits, - or _", i+1)
		}
		if _, exists := ring.keys[id]; exists {
			return nil, fmt.Errorf("entry %d repeats an id", i+1)
		}
		key, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(key) != 32 {
			return nil, fmt.Errorf("entry %d needs a key of 32 bytes in base64", i+1)
		}
		block, err := aes.NewCipher(key)
		if err != nil {
			return nil, err
		}
		aead, err := cipher.NewGCM(block)
		if err != nil {
			return nil, err
		}
		ring.keys[id] = aead
		if ring.first == "" {
			ring.first = id
		}
	}
	return ring, nil
}

// owner ties a stored value to its row: copied to another connection it cannot be read.
func owner(tenantID uint, connectionID string) []byte {
	return []byte(fmt.Sprintf("wapro-integration:%d:%s", tenantID, connectionID))
}

func (k *Keyring) encrypt(tenantID uint, connectionID, value string) (string, error) {
	aead := k.keys[k.first]
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := aead.Seal(nonce, nonce, []byte(value), owner(tenantID, connectionID))
	return k.first + ":" + base64.StdEncoding.EncodeToString(sealed), nil
}

func (k *Keyring) decrypt(tenantID uint, connectionID, stored string) (string, error) {
	id, encoded, _ := strings.Cut(stored, ":")
	aead, ok := k.keys[id]
	if !ok {
		return "", errUnreadable
	}
	sealed, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(sealed) < aead.NonceSize() {
		return "", errUnreadable
	}
	value, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():], owner(tenantID, connectionID))
	if err != nil {
		return "", errUnreadable
	}
	return string(value), nil
}
