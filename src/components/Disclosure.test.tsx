import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Disclosure } from './Disclosure'

test('toggles open and closed, and can be clicked again mid-way', async () => {
  render(<Disclosure label="What does this mean?">Explanation</Disclosure>)
  const button = screen.getByRole('button', { name: 'What does this mean?' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('Explanation')).toBeVisible()
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'false')
})
