import { createEmojiClient } from '@linjian/api-contract/community'
import { client } from '../../../app/api'
export const emojiApi = createEmojiClient(client)
