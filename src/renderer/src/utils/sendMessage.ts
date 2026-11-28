//* Sends a message with its staged attachments: the text goes with the first file, the others follow alone
// `onSent` is called after each part that really left: if the 3rd file fails, the input only keeps that one
// and the next, and trying again does not send the text and the first two a second time.
export type OnSent = (file?: File) => void

export const sendMessage = async (conv: string, text: string, files: File[], onSent: OnSent, channel?: string): Promise<void> => {
  if (files.length === 0) {
    await window.api.send(conv, text, channel)
    return onSent()
  }
  for (const [i, file] of files.entries()) {
    await window.api.sendFile(conv, file, channel, i === 0 ? text : '')
    onSent(file)
  }
}
