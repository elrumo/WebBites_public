import { defineHandler } from 'nitro/h3'

export default defineHandler(async (event) => {
    return {res: "Hi there!"}
})

