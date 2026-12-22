//go:build linux && !android

package main

import "meshport/internal/agent"

func setupTrayPopup(*agent.Agent, []func()) {}
func closeOwnedWindows()                    {}
