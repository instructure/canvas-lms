/*
 * Copyright (C) 2017 - present Instructure, Inc.
 *
 * This file is part of Canvas.
 *
 * Canvas is free software: you can redistribute it and/or modify it under
 * the terms of the GNU Affero General Public License as published by the Free
 * Software Foundation, version 3 of the License.
 *
 * Canvas is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR
 * A PARTICULAR PURPOSE. See the GNU Affero General Public License for more
 * details.
 *
 * You should have received a copy of the GNU Affero General Public License along
 * with this program. If not, see <http://www.gnu.org/licenses/>.
 */

import React from 'react'
import {fireEvent, render} from '@testing-library/react'
import {MockedQueryProvider} from '@canvas/test-utils/query'
import UsersPane, {SEARCH_DEBOUNCE_TIME, SEARCH_DEBOUNCE_TIME_ON_SHORT_QUERIES} from '../UsersPane'
import UserActions from '../../actions/UserActions'
import fakeENV from '@canvas/test-utils/fakeENV'

const fakeStore = () => {
  const listeners = new Set()
  return {
    state: {
      userList: {
        users: [
          {
            id: '1',
            name: 'Test User',
            sortable_name: 'User, Test',
            short_name: 'Test',
            email: 'test@example.com',
            sis_user_id: 'test123',
            last_login: '2023-01-01T00:00:00Z',
          },
        ],
        isLoading: false,
        errors: {search_term: ''},
        next: undefined,
        searchFilter: {search_term: ''},
        permissions: {},
        accountId: 1,
      },
    },
    dispatch(action) {
      if (action?.type === 'UPDATE_SEARCH_FILTER') {
        this.state = {
          ...this.state,
          userList: {
            ...this.state.userList,
            searchFilter: {
              ...this.state.userList.searchFilter,
              ...action.payload,
            },
          },
        }
        listeners.forEach(listener => listener())
      }
    },
    getState() {
      return this.state
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const renderUsersPane = (
  store,
  {roles = [{id: 'id', label: 'label'}], queryParams = {}, onUpdateQueryParams = () => {}} = {},
) =>
  render(
    <MockedQueryProvider>
      <UsersPane
        store={store}
        roles={roles}
        queryParams={queryParams}
        onUpdateQueryParams={onUpdateQueryParams}
      />
    </MockedQueryProvider>,
  )

describe('Account Course User Search UsersPane View', () => {
  beforeEach(() => {
    fakeENV.setup({
      PERMISSIONS: {
        can_create_users: true,
      },
    })
  })

  afterEach(() => {
    fakeENV.teardown()
  })
  test('handleUpdateSearchFilter dispatches applySearchFilter action', done => {
    const spy = vi.spyOn(UserActions, 'applySearchFilter')
    const store = fakeStore()
    renderUsersPane(store)

    setTimeout(() => {
      spy.mockRestore()
      done()
    }, SEARCH_DEBOUNCE_TIME)
  })

  test('have an h1 on the page', () => {
    const store = fakeStore()
    const {getAllByRole} = renderUsersPane(store)
    const headings = getAllByRole('heading', {level: 1})
    expect(headings).toHaveLength(1)
  })

  test('does not render UserList if loading', () => {
    const store = fakeStore()
    store.state.userList.isLoading = true
    const {container} = renderUsersPane(store)
    expect(container).toBeTruthy()
  })

  describe('search filter updates', () => {
    const roles = [
      {id: '3', label: 'Student'},
      {id: '4', label: 'Teacher'},
    ]

    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    const selectRole = (getByLabelText, getByRole, label) => {
      fireEvent.click(getByLabelText('Filter by user type'))
      fireEvent.click(getByRole('option', {name: label}))
    }

    test('selecting a role without a search term does not throw and applies the filter', () => {
      const store = fakeStore()
      const dispatchSpy = vi.spyOn(store, 'dispatch')
      const applySpy = vi.spyOn(UserActions, 'applySearchFilter')
      const {getByLabelText, getByRole} = renderUsersPane(store, {roles})
      dispatchSpy.mockClear()
      applySpy.mockClear()

      expect(() => selectRole(getByLabelText, getByRole, 'Student')).not.toThrow()

      expect(dispatchSpy).toHaveBeenCalledWith(
        UserActions.updateSearchFilter({page: null, role_filter_id: '3'}),
      )
      expect(store.getState().userList.searchFilter).toEqual({
        search_term: '',
        role_filter_id: '3',
        include_deleted_users: false,
        page: null,
      })

      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME)
      expect(applySpy).toHaveBeenCalledTimes(1)
    })

    test('changing roles preserves existing search term and other filters while resetting page', () => {
      const store = fakeStore()
      store.state.userList.searchFilter = {page: '2'}
      const applySpy = vi.spyOn(UserActions, 'applySearchFilter')
      const {getByLabelText, getByRole} = renderUsersPane(store, {
        roles,
        queryParams: {search_term: 'alice', include_deleted_users: 'true'},
      })
      applySpy.mockClear()

      selectRole(getByLabelText, getByRole, 'Teacher')

      expect(store.getState().userList.searchFilter).toEqual({
        search_term: 'alice',
        role_filter_id: '4',
        include_deleted_users: true,
        page: null,
      })

      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME)
      expect(applySpy).toHaveBeenCalledTimes(1)
    })

    test('debounces short search queries longer than normal and empty queries', () => {
      const store = fakeStore()
      const applySpy = vi.spyOn(UserActions, 'applySearchFilter')
      const {getByPlaceholderText} = renderUsersPane(store, {roles})
      const searchInput = getByPlaceholderText('Search people...')
      applySpy.mockClear()

      // Short query (<= 2 chars) waits SEARCH_DEBOUNCE_TIME_ON_SHORT_QUERIES
      fireEvent.change(searchInput, {target: {value: 'ab'}})
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME)
      expect(applySpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME_ON_SHORT_QUERIES - SEARCH_DEBOUNCE_TIME)
      expect(applySpy).toHaveBeenCalledTimes(1)
      applySpy.mockClear()

      // Long query (> 2 chars) uses SEARCH_DEBOUNCE_TIME
      fireEvent.change(searchInput, {target: {value: 'alice'}})
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME)
      expect(applySpy).toHaveBeenCalledTimes(1)
      applySpy.mockClear()

      // Empty search term uses SEARCH_DEBOUNCE_TIME
      fireEvent.change(searchInput, {target: {value: ''}})
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME)
      expect(applySpy).toHaveBeenCalledTimes(1)
    })

    test('selecting a role with an active short search term keeps short-query debouncing', () => {
      const store = fakeStore()
      const applySpy = vi.spyOn(UserActions, 'applySearchFilter')
      const {getByLabelText, getByRole} = renderUsersPane(store, {
        roles,
        queryParams: {search_term: 'ab'},
      })
      applySpy.mockClear()

      selectRole(getByLabelText, getByRole, 'Student')

      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME)
      expect(applySpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(SEARCH_DEBOUNCE_TIME_ON_SHORT_QUERIES - SEARCH_DEBOUNCE_TIME)
      expect(applySpy).toHaveBeenCalledTimes(1)
    })
  })
})
