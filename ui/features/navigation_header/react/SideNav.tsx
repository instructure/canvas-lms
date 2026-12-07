/*
 * Copyright (C) 2023 - present Instructure, Inc.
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

import React, {useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useState} from 'react'
import {SideNavBar} from '@instructure/ui-side-nav-bar'
import {Badge} from '@instructure/ui-badge'
import {CloseButton} from '@instructure/ui-buttons'
import {Spinner} from '@instructure/ui-spinner'
import {Tray} from '@instructure/ui-tray'
import {View} from '@instructure/ui-view'
import {Avatar} from '@instructure/ui-avatar'
import {Img} from '@instructure/ui-img'
import {
  IconAdminLine,
  IconCalendarMonthLine,
  IconCanvasLogoSolid,
  IconClockLine,
  IconCoursesLine,
  IconDashboardLine,
  IconExternalLinkLine,
  IconFolderLine,
  IconHomeLine,
  IconInboxLine,
  IconInfoLine,
  IconLifePreserverLine,
  IconQuestionLine,
  IconSettingsLine,
} from '@instructure/ui-icons'
import {AccessibleContent, ScreenReaderContent} from '@instructure/ui-a11y-content'
import {useScope as createI18nScope} from '@canvas/i18n'
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query'
import {getUnreadCount} from './queries/unreadCountQuery'
import type {ExternalTool} from './utils'
import {
  filterAndProcessTools,
  getActiveItem,
  getTrayLabel,
  getTrayPortal,
  sideNavReducer,
} from './utils'
import {getSettingAsync, setSetting} from '@canvas/settings-query/react/settingsQuery'
import {SVGIcon} from '@instructure/ui-svg-images'
import {sessionStoragePersister} from '@instructure/platform-query'
import {useBroadcastQuery} from '@instructure/platform-query/broadcast'

const I18n = createI18nScope('sidenav')

// Mortarboard with an AI spark; same artwork as app/views/shared/svg/_svg_icon_faculty.svg
const FACULTY_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 280"><path fill-rule="evenodd" d="M140,40L268,100L140,160L12,100Z M140,57.7L49.7,100L140,142.3L230.3,100Z"/><path d="M64,116V196C64,215 100,230 140,230C180,230 216,215 216,196V116H200V196C200,205 172,214 140,214C108,214 80,205 80,196V116Z"/><path d="M140,90a10,10 0 1,1 -0.01,0Z M140,94H244V106H140Z M232,100H244V178H232Z M238,172c7,0 12,5 12,12v18c0,4 -3,6 -6,6h-12c-3,0 -6,-2 -6,-6v-18c0,-7 5,-12 12,-12Z"/><path d="M48,6C52,27 57,32 78,36C57,40 52,45 48,66C44,45 39,40 18,36C39,32 44,27 48,6Z"/></svg>'

const CoursesTray = React.lazy(() => import('./trays/CoursesTray'))
const GroupsTray = React.lazy(() => import('./trays/GroupsTray'))
const AccountsTray = React.lazy(() => import('./trays/AccountsTray'))
const ProfileTray = React.lazy(() => import('./trays/ProfileTray'))
const HistoryTray = React.lazy(() => import('./trays/HistoryTray'))
const HelpTray = React.lazy(() => import('./trays/HelpTray'))

export const InformationIconEnum = {
  INFORMATION: 'information',
  FOLDER: 'folder',
  COG: 'cog',
  LIFE_SAVER: 'lifepreserver',
}

const defaultActiveItem = getActiveItem()

const initialState = {
  isTrayOpen: false,
  activeTray: null,
  selectedNavItem: defaultActiveItem,
  previousSelectedNavItem: defaultActiveItem,
}
interface ISideNav {
  externalTools?: Array<ExternalTool>
}

const SideNav: React.FC<ISideNav> = ({externalTools = []}) => {
  const [collapseSideNav, setCollapseSideNav] = useState(window.ENV.SETTINGS.collapse_global_nav)
  const [state, dispatch] = useReducer(sideNavReducer, initialState)
  const {isTrayOpen, activeTray, selectedNavItem, previousSelectedNavItem} = state
  const processedTools = useMemo(() => filterAndProcessTools(externalTools), [externalTools])

  const {mutate: setCollapseGlobalNav} = useMutation({
    mutationFn: setSetting,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ['settings', 'collapse_global_nav'],
      }),
  })

  const updateCollapseGlobalNav = (newState: boolean) => {
    setCollapseSideNav(newState)
    setCollapseGlobalNav({
      setting: 'collapse_global_nav',
      newState,
    })
  }

  const handleActiveTray = useCallback((tray: string | null, showActiveTray = false) => {
    if (showActiveTray) {
      dispatch({type: 'SET_ACTIVE_TRAY', payload: tray})
    }

    dispatch({type: 'SET_SELECTED_NAV_ITEM', payload: tray})
  }, [])

  useEffect(() => {
    if (!isTrayOpen) {
      const timer = setTimeout(() => {
        dispatch({type: 'RESET_ACTIVE_TRAY'})
        dispatch({type: 'SET_SELECTED_NAV_ITEM', payload: previousSelectedNavItem})
      }, 100)
      return () => clearTimeout(timer)
    }
  }, [isTrayOpen, previousSelectedNavItem])

  const [trayShouldContainFocus, setTrayShouldContainFocus] = useState(false)
  const [overrideDismiss] = useState(false)

  let logoUrl = null
  const queryClient = useQueryClient()
  const isK5User = window.ENV.K5_USER
  const helpIcon = window.ENV.help_link_icon

  const getHelpIcon = (): JSX.Element => {
    switch (helpIcon) {
      case InformationIconEnum.INFORMATION:
        return <IconInfoLine data-testid="HelpInfo" />
      case InformationIconEnum.FOLDER:
        return <IconFolderLine data-testid="HelpFolder" />
      case InformationIconEnum.COG:
        return <IconSettingsLine data-testid="HelpCog" />
      case InformationIconEnum.LIFE_SAVER:
        return <IconLifePreserverLine data-testid="HelpLifePreserver" />
      default:
        return <IconQuestionLine data-testid="HelpQuestion" />
    }
  }
  const countsEnabled = Boolean(
    window.ENV.current_user_id && !window.ENV.current_user?.fake_student,
  )

  const brandConfig =
    (window.ENV.active_brand_config as {
      variables: {'ic-brand-header-image': string}
    }) ?? null
  if (brandConfig) {
    const variables = brandConfig.variables
    logoUrl = variables['ic-brand-header-image']
  }

  const {data: releaseNotesBadgeDisabled} = useQuery({
    queryKey: ['settings', 'release_notes_badge_disabled'],
    queryFn: getSettingAsync,
    enabled: countsEnabled && ENV.FEATURES.embedded_release_notes,
    persister: sessionStoragePersister.persisterFn,
  })

  const {data: unreadContentSharesCount} = useQuery({
    queryKey: ['unread_count', 'content_shares'],
    queryFn: getUnreadCount,
    staleTime: 60 * 60 * 1000, // 1 hour
    enabled: countsEnabled && ENV.CAN_VIEW_CONTENT_SHARES,
    refetchOnWindowFocus: true,
    persister: sessionStoragePersister.persisterFn,
  })

  useBroadcastQuery({
    queryKey: ['unread_count', 'content_shares'],
  })

  const {data: unreadConversationsCount} = useQuery({
    queryKey: ['unread_count', 'conversations'],
    queryFn: getUnreadCount,
    staleTime: 2 * 60 * 1000, // two minutes
    enabled: countsEnabled && !ENV.current_user_disabled_inbox,
    persister: sessionStoragePersister.persisterFn,
    refetchOnWindowFocus: true,
  })

  useBroadcastQuery({
    queryKey: ['unread_count', 'conversations'],
  })

  const {data: unreadReleaseNotesCount} = useQuery({
    queryKey: ['unread_count', 'release_notes'],
    queryFn: getUnreadCount,
    staleTime: 24 * 60 * 60 * 1000, // 24 hours
    enabled: countsEnabled && ENV.FEATURES.embedded_release_notes && !releaseNotesBadgeDisabled,
    persister: sessionStoragePersister.persisterFn,
  })

  useLayoutEffect(() => {
    const collapseDiv = document.querySelectorAll('[aria-label="Main navigation"]')[0]
      .childNodes[1] as HTMLElement
    const collapseButton = collapseDiv.childNodes[0] as HTMLElement
    collapseButton.id = 'sidenav-toggle'

    if (collapseSideNav) document.body.classList.remove('primary-nav-expanded')
    else document.body.classList.add('primary-nav-expanded')
  }, [collapseSideNav, selectedNavItem])

  return (
    <>
      <a href="#content" id="skip_navigation_link">
        {I18n.t('Skip To Content')}
      </a>
      <div
        role="region"
        className="ic-app-header__main-navigation"
        aria-label={I18n.t('Global Navigation')}
      >
        <SideNavBar
          id="instui-sidenav"
          label="Main navigation"
          toggleLabel={{
            expandedLabel: 'Minimize Navigation',
            minimizedLabel: 'Expand Navigation',
          }}
          defaultMinimized={collapseSideNav}
          onMinimized={e =>
            e.nativeEvent.type === 'click' && updateCollapseGlobalNav(!collapseSideNav)
          }
          themeOverride={{
            minimizedWidth: '100%',
            toggleTransition: '200ms',
          }}
          data-testid="sidenav-container"
        >
          <SideNavBar.Item
            id="logomark"
            icon={
              !logoUrl ? (
                <IconCanvasLogoSolid
                  data-testid="sidenav-canvas-logo"
                  size={collapseSideNav ? 'small' : 'medium'}
                  // unsure why this is necessary?
                  style={{display: 'none'}}
                />
              ) : (
                <Img
                  display="inline-block"
                  alt="sidenav-brand-logomark"
                  src={logoUrl}
                  data-testid="sidenav-brand-logomark"
                />
              )
            }
            label={<ScreenReaderContent>{I18n.t('Home')}</ScreenReaderContent>}
            href="/"
            minimized={collapseSideNav}
            data-testid="sidenav-header-logo"
          />
          <SideNavBar.Item
            id="profile-tray"
            icon={
              <Badge
                count={unreadContentSharesCount}
                formatOutput={(count: string) =>
                  (unreadContentSharesCount || 0) > 0 ? (
                    <AccessibleContent
                      alt={I18n.t(
                        {
                          one: 'One unread share.',
                          other: '%{count} unread shares.',
                        },
                        {count},
                      )}
                    >
                      {count}
                    </AccessibleContent>
                  ) : (
                    ''
                  )
                }
              >
                <Avatar
                  id="user-avatar"
                  name={window.ENV.current_user.display_name}
                  size={collapseSideNav ? 'x-small' : 'small'}
                  src={window.ENV.current_user.avatar_image_url}
                  data-testid="sidenav-user-avatar"
                  showBorder="always"
                  frameBorder={4}
                  themeOverride={{
                    background: 'transparent',
                    borderColor: '#ffffff',
                    borderWidthSmall: '2px',
                    borderWidthMedium: '2px',
                  }}
                />
              </Badge>
            }
            label={I18n.t('Account')}
            href="/profile/settings"
            onClick={event => {
              event.preventDefault()
              handleActiveTray('profile', true)
            }}
            selected={selectedNavItem === 'profile'}
            data-selected={selectedNavItem === 'profile'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="accounts-tray"
            icon={<IconAdminLine />}
            label={I18n.t('Admin')}
            href="/accounts"
            onClick={event => {
              event.preventDefault()
              handleActiveTray('accounts', true)
            }}
            selected={selectedNavItem === 'accounts'}
            data-selected={selectedNavItem === 'accounts'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="dashboard-tray"
            icon={isK5User ? <IconHomeLine data-testid="K5HomeIcon" /> : <IconDashboardLine />}
            label={isK5User ? I18n.t('Home') : I18n.t('Dashboard')}
            href="/"
            onClick={() => handleActiveTray('dashboard')}
            selected={selectedNavItem === 'dashboard' || selectedNavItem === ''}
            data-selected={selectedNavItem === 'dashboard' || selectedNavItem === ''}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="courses-tray"
            icon={<IconCoursesLine />}
            label={isK5User ? I18n.t('Subjects') : I18n.t('Courses')}
            href="/courses"
            onClick={event => {
              event.preventDefault()
              handleActiveTray('courses', true)
            }}
            selected={selectedNavItem === 'courses'}
            data-selected={selectedNavItem === 'courses'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="calendar-tray"
            icon={<IconCalendarMonthLine />}
            label={I18n.t('Calendar')}
            href="/calendar"
            onClick={() => handleActiveTray('calendar')}
            selected={selectedNavItem === 'calendar'}
            data-selected={selectedNavItem === 'calendar'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="conversations-tray"
            icon={
              <Badge
                count={unreadConversationsCount}
                formatOutput={(count: string) =>
                  (unreadConversationsCount || 0) > 0 ? (
                    <AccessibleContent
                      alt={I18n.t(
                        {
                          one: 'One unread message.',
                          other: '%{count} unread messages.',
                        },
                        {count},
                      )}
                    >
                      {count}
                    </AccessibleContent>
                  ) : (
                    ''
                  )
                }
              >
                <IconInboxLine />
              </Badge>
            }
            label={I18n.t('Inbox')}
            href="/conversations"
            onClick={() => handleActiveTray('conversations')}
            selected={selectedNavItem === 'conversations'}
            data-selected={selectedNavItem === 'conversations'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="faculty-tray"
            icon={<SVGIcon src={FACULTY_ICON_SVG} data-testid="FacultyIcon" />}
            label={I18n.t('Faculty')}
            href="/faculty"
            onClick={() => handleActiveTray('faculty')}
            selected={selectedNavItem === 'faculty'}
            data-selected={selectedNavItem === 'faculty'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
          <SideNavBar.Item
            id="history-tray"
            icon={<IconClockLine />}
            label={I18n.t('History')}
            href={window.ENV.page_view_update_url}
            onClick={event => {
              event.preventDefault()
              handleActiveTray('history', true)
            }}
            selected={selectedNavItem === 'history'}
            data-selected={selectedNavItem === 'history'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />

          {processedTools.map(tool => {
            let toolHref = tool.href?.toString() || '#'
            if (!tool.href?.includes('toolId')) {
              toolHref += `&toolId=${tool.toolId}`
            }
            return (
              <SideNavBar.Item
                key={tool.toolId}
                id={`${tool.toolId}-external-tool-tray`}
                icon={
                  tool.svgPath ? (
                    <SVGIcon viewBox="0 0 64 64" src={tool.svgPath} title="svg-external-tool" />
                  ) : tool.toolImg ? (
                    <Img width="26px" height="26px" src={tool.toolImg} alt="" />
                  ) : (
                    <IconExternalLinkLine data-testid="IconExternalLinkLine" size="small" />
                  )
                }
                label={tool.label}
                href={toolHref}
                onClick={() => handleActiveTray(tool.toolId)}
                selected={selectedNavItem === tool.toolId}
                data-selected={selectedNavItem === tool.toolId}
                themeOverride={{
                  fontWeight: 400,
                }}
                minimized={collapseSideNav}
              />
            )
          })}

          <SideNavBar.Item
            id="help-tray"
            icon={
              <Badge
                count={unreadReleaseNotesCount}
                formatOutput={(count: string) =>
                  (unreadReleaseNotesCount || 0) > 0 && !releaseNotesBadgeDisabled ? (
                    <AccessibleContent
                      alt={I18n.t(
                        {
                          one: 'One unread release note.',
                          other: '%{count} unread release notes.',
                        },
                        {count},
                      )}
                    >
                      {count}
                    </AccessibleContent>
                  ) : (
                    ''
                  )
                }
              >
                {getHelpIcon()}
              </Badge>
            }
            label={I18n.t('Help')}
            onClick={event => {
              event.preventDefault()
              handleActiveTray('help', true)
            }}
            selected={selectedNavItem === 'help'}
            data-selected={selectedNavItem === 'help'}
            themeOverride={{
              fontWeight: 400,
            }}
            minimized={collapseSideNav}
          />
        </SideNavBar>
        <Tray
          key={activeTray}
          label={getTrayLabel(activeTray)}
          size="small"
          open={isTrayOpen}
          // We need to override closing trays
          // so the tour can properly go through them
          // without them unexpectedly closing.
          onDismiss={
            overrideDismiss
              ? () => {}
              : () => {
                  dispatch({type: 'SET_IS_TRAY_OPEN', payload: false})
                  setTrayShouldContainFocus(false)
                }
          }
          shouldCloseOnDocumentClick={true}
          shouldContainFocus={trayShouldContainFocus}
          mountNode={getTrayPortal()}
          themeOverride={{smallWidth: '28em'}}
        >
          <div className={`navigation-tray-container ${activeTray}-tray`}>
            <CloseButton
              placement="end"
              onClick={() => {
                dispatch({type: 'SET_IS_TRAY_OPEN', payload: false})
                setTrayShouldContainFocus(false)
              }}
              screenReaderLabel={I18n.t('Close')}
            />
            <div className="tray-with-space-for-global-nav">
              <React.Suspense
                fallback={
                  <View display="block" textAlign="center">
                    <Spinner
                      size="large"
                      delay={200}
                      margin="large auto"
                      renderTitle={() => I18n.t('Loading')}
                    />
                  </View>
                }
              >
                {activeTray === 'accounts' && <AccountsTray />}
                {activeTray === 'courses' && <CoursesTray />}
                {activeTray === 'groups' && <GroupsTray />}
                {activeTray === 'profile' && <ProfileTray />}
                {activeTray === 'history' && <HistoryTray />}
                {activeTray === 'help' && (
                  <HelpTray
                    closeTray={() => dispatch({type: 'SET_IS_TRAY_OPEN', payload: false})}
                  />
                )}
              </React.Suspense>
            </div>
          </div>
        </Tray>
      </div>
    </>
  )
}

export default SideNav
