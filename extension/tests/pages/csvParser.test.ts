import { describe, it, expect } from 'vitest'
import { parseCsv } from '../../src/pages/Contacts/utils/csvParser'

describe('parseCsv', () => {
  describe('header handling', () => {
    it('skips header line when it contains "name" (case-insensitive)', () => {
      const csv = `Name,Phone,Email,Link ID,Tags,Birthday,Notes,WhatsApp ID,Server
John Doe,+1234567890,,,,,,`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('John Doe')
    })

    it('skips header line when "name" appears in different casing', () => {
      const csv = `NAME,Phone
Alice,+1111111111,,,,,,,`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('Alice')
    })

    it('does not skip first line when it does not contain "name"', () => {
      const csv = `John Doe,+1234567890,,,,,,`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('John Doe')
    })
  })

  describe('line splitting and filtering', () => {
    it('splits by newlines and filters empty lines', () => {
      const csv = `John Doe,+1234567890,,,,,,\n\n\nAlice,+1111111111,,,,,,\n\n`
      const result = parseCsv(csv)
      expect(result).toHaveLength(2)
    })

    it('returns empty array for empty string', () => {
      expect(parseCsv('')).toEqual([])
    })

    it('returns empty array for whitespace-only input', () => {
      expect(parseCsv('   \n  \n  ')).toEqual([])
    })
  })

  describe('basic column parsing', () => {
    it('parses name and phone from minimal CSV', () => {
      const csv = `John Doe,+1234567890`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({
        name: 'John Doe',
        phone: '+1234567890',
      })
    })

    it('parses all columns correctly', () => {
      const csv = `John Doe,+1 (234) 567-890,john@example.com,link123,tag1;tag2,1992-11-19,Birthday notes,wa123,c.us`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({
        name: 'John Doe',
        phone: '+1234567890',
        email: 'john@example.com',
        linkId: 'link123',
        birthday: '1992-11-19',
        notes: 'Birthday notes',
        whatsappId: 'wa123',
        server: 'c.us',
      })
      expect(result[0].tags).toEqual(['tag1', 'tag2'])
    })

    it('provides empty string defaults for missing optional columns', () => {
      const csv = `John Doe,+1234567890`
      const result = parseCsv(csv)
      expect(result[0]).toMatchObject({
        email: '',
        linkId: '',
        notes: '',
        whatsappId: '',
        server: '',
      })
      expect(result[0].tags).toEqual([])
    })
  })

  describe('phone number cleaning', () => {
    it('strips non-digit and non-plus characters from phone', () => {
      const csv = `John Doe,+1 (234) 567-890`
      const result = parseCsv(csv)
      expect(result[0].phone).toBe('+1234567890')
    })

    it('removes spaces, dashes, parentheses from phone', () => {
      const csv = `Jane,(123) 456-7890`
      const result = parseCsv(csv)
      expect(result[0].phone).toBe('1234567890')
    })

    it('preserves leading plus sign in phone numbers', () => {
      const csv = `Bob,+44 20 7946 0958`
      const result = parseCsv(csv)
      expect(result[0].phone).toBe('+442079460958')
    })

    it('handles phone with only digits', () => {
      const csv = `Alice,1234567890`
      const result = parseCsv(csv)
      expect(result[0].phone).toBe('1234567890')
    })
  })

  describe('tag parsing', () => {
    it('splits tags by semicolon and trims whitespace', () => {
      const csv = `John,+1234567890,,,  VIP  ;  Premium  ;  Gold ,,,,`
      const result = parseCsv(csv)
      expect(result[0].tags).toEqual(['VIP', 'Premium', 'Gold'])
    })

    it('filters out empty tags from semicolons', () => {
      const csv = `John,+1234567890,,,tag1;;tag2;;;tag3,,,,`
      const result = parseCsv(csv)
      expect(result[0].tags).toEqual(['tag1', 'tag2', 'tag3'])
    })

    it('returns empty array when no tags provided', () => {
      const csv = `John,+1234567890,,,,,,,,`
      const result = parseCsv(csv)
      expect(result[0].tags).toEqual([])
    })

    it('returns empty array when tags column is missing', () => {
      const csv = `John,+1234567890`
      const result = parseCsv(csv)
      expect(result[0].tags).toEqual([])
    })

    it('handles single tag without semicolons', () => {
      const csv = `John,+1234567890,,,VIP,,,,`
      const result = parseCsv(csv)
      expect(result[0].tags).toEqual(['VIP'])
    })
  })

  describe('quoted value handling', () => {
    it('handles values wrapped in double quotes', () => {
      const csv = `"John Doe","+1234567890"`
      const result = parseCsv(csv)
      expect(result[0].name).toBe('John Doe')
      expect(result[0].phone).toBe('+1234567890')
    })

    it('handles commas inside quoted values', () => {
      const csv = `"Doe, John","+1234567890","john@example.com"`
      const result = parseCsv(csv)
      expect(result[0].name).toBe('Doe, John')
      expect(result[0].email).toBe('john@example.com')
    })

    it('handles quoted tag values with semicolons', () => {
      const csv = `"John","+1234567890","","","tag1;tag2;tag3"`
      const result = parseCsv(csv)
      expect(result[0].tags).toEqual(['tag1', 'tag2', 'tag3'])
    })

    it('handles quoted notes with special characters', () => {
      const csv = `"John","+1234567890","","","","","Some notes, with commas",`
      const result = parseCsv(csv)
      expect(result[0].notes).toBe('Some notes, with commas')
    })
  })

  describe('row inclusion logic', () => {
    it('includes row when name and phone are both present', () => {
      const csv = `John Doe,+1234567890`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
    })

    it('includes row when only whatsappId is present (no name/phone)', () => {
      const csv = `,,,,,, ,wa123,`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0].whatsappId).toBe('wa123')
      expect(result[0].name).toBe('')
      expect(result[0].phone).toBe('')
    })

    it('excludes row when only name is present (no phone, no whatsappId)', () => {
      const csv = `John Doe,`
      // Only 1 column means values.length < 2, so excluded
      // But let's test with 2 empty columns where phone is empty
      const csv2 = `John Doe, ,,,,,,`
      const result2 = parseCsv(csv2)
      expect(result2).toHaveLength(0)
    })

    it('excludes row when only phone is present (no name, no whatsappId)', () => {
      const csv = `, +1234567890,,,,,,`
      const result = parseCsv(csv)
      expect(result).toHaveLength(0)
    })

    it('excludes rows with fewer than 2 columns', () => {
      const csv = `only_one_column`
      const result = parseCsv(csv)
      expect(result).toHaveLength(0)
    })

    it('includes row when whatsappId is present even without name and phone', () => {
      const csv = `,,,,,, , wa_id_here, c.us`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      expect(result[0].whatsappId).toBe('wa_id_here')
    })
  })

  describe('date parsing (via birthday column)', () => {
    it('preserves already-formatted ISO dates', () => {
      const csv = `John,+1234567890,,,,1992-11-19,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('1992-11-19')
    })

    it('parses dd/MM/yyyy format to ISO', () => {
      const csv = `John,+1234567890,,,,19/11/1992,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('1992-11-19')
    })

    it('parses dd-MM-yyyy format to ISO', () => {
      const csv = `John,+1234567890,,,,19-11-1992,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('1992-11-19')
    })

    it('parses yyyy/MM/dd format to ISO', () => {
      const csv = `John,+1234567890,,,,1992/11/19,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('1992-11-19')
    })

    it('parses two-digit year with >50 as 19xx', () => {
      const csv = `John,+1234567890,,,,19/11/92,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('1992-11-19')
    })

    it('parses two-digit year with <=50 as 20xx', () => {
      const csv = `John,+1234567890,,,,15/03/25,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('2025-03-15')
    })

    it('returns original string for unparseable dates', () => {
      const csv = `John,+1234567890,,,,not-a-date,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('not-a-date')
    })

    it('returns empty string for empty birthday column', () => {
      const csv = `John,+1234567890,,,,,,,,`
      const result = parseCsv(csv)
      expect(result[0].birthday).toBe('')
    })
  })

  describe('multiple rows', () => {
    it('parses multiple contacts from multiple lines', () => {
      const csv = `Name,Phone,Email,Link ID,Tags,Birthday,Notes,WhatsApp ID,Server
Alice,+1111111111,alice@test.com,,,,,
Bob,+2222222222,bob@test.com,,,,,
Charlie,+3333333333,,,,,,,`
      const result = parseCsv(csv)
      expect(result).toHaveLength(3)
      expect(result[0].name).toBe('Alice')
      expect(result[1].name).toBe('Bob')
      expect(result[2].name).toBe('Charlie')
    })

    it('preserves row order', () => {
      const csv = `First,+1111111111,,,,,,\nSecond,+2222222222,,,,,,\nThird,+3333333333,,,,,,`
      const result = parseCsv(csv)
      expect(result.map(r => r.name)).toEqual(['First', 'Second', 'Third'])
    })
  })

  describe('edge cases', () => {
    it('handles single row with all fields populated', () => {
      const csv = `Jane Doe,+1-555-123-4567,jane@example.com,LID001,Friend;Colleague,1990-05-15,Important contact,jane_wa,business`
      const result = parseCsv(csv)
      expect(result).toHaveLength(1)
      const contact = result[0]
      expect(contact.name).toBe('Jane Doe')
      expect(contact.phone).toBe('+15551234567')
      expect(contact.email).toBe('jane@example.com')
      expect(contact.linkId).toBe('LID001')
      expect(contact.tags).toEqual(['Friend', 'Colleague'])
      expect(contact.birthday).toBe('1990-05-15')
      expect(contact.notes).toBe('Important contact')
      expect(contact.whatsappId).toBe('jane_wa')
      expect(contact.server).toBe('business')
    })

    it('handles values with extra whitespace around commas', () => {
      const csv = `  John  ,  +1234567890  ,  john@test.com  `
      const result = parseCsv(csv)
      expect(result[0].name).toBe('John')
      expect(result[0].phone).toBe('+1234567890')
      expect(result[0].email).toBe('john@test.com')
    })
  })
})
